package dev.fathom.service;

import dev.fathom.dto.ApiDtos.AnalysisDto;
import dev.fathom.dto.ApiDtos.ItemCardDto;
import dev.fathom.dto.ApiDtos.ItemDetailDto;
import dev.fathom.dto.ApiDtos.NoteDto;
import dev.fathom.dto.ApiDtos.RelatedSignalDto;

import java.net.URI;
import java.time.Duration;
import java.time.OffsetDateTime;
import java.util.*;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Deterministic, zero-LLM-cost Cross-Source Event Clustering & Multi-Source Resonance helper.
 * Mirrors worker/src/lib/clustering.ts for 100% API contract parity.
 */
public final class EventClustering {

    public static final int DEFAULT_PROXIMITY_DAYS = 14;
    public static final int MAX_RELATED_SIGNALS = 8;
    public static final int MAX_BOOSTED_SCORE = 98;
    public static final int MUST_READ_SCORE_THRESHOLD = 80;

    private static final Pattern ARXIV_URL_PATTERN = Pattern.compile(
            "(?:arxiv\\.org/(?:abs|pdf|html)|huggingface\\.co/papers)/(\\d{4}\\.\\d{4,5})(?:v\\d+)?(?:\\.pdf)?(?:[/?#]|$)",
            Pattern.CASE_INSENSITIVE
    );
    private static final Pattern ARXIV_ID_PATTERN = Pattern.compile(
            "^(?:arxiv:)?(\\d{4}\\.\\d{4,5})(?:v\\d+)?$",
            Pattern.CASE_INSENSITIVE
    );
    private static final Pattern REPO_FULL_NAME_PATTERN = Pattern.compile(
            "^([A-Za-z0-9_.-]+)/([A-Za-z0-9_.-]+)$"
    );
    private static final Pattern GITHUB_REPO_SEGMENT_PATTERN = Pattern.compile(
            "^[A-Za-z0-9_.-]+$"
    );

    private static final Set<String> NON_REPO_ROOTS = Set.of(
            "topics", "explore", "marketplace", "settings", "notifications",
            "issues", "pulls", "search", "trending", "orgs", "sponsors",
            "features", "pricing", "login", "signup", "about", "collections",
            "events", "apps", "site", "security", "customer-stories",
            "enterprise", "team"
    );

    private static final Set<String> TRACKING_PARAMS = Set.of(
            "ref", "source", "fbclid", "gclid", "s"
    );

    private EventClustering() {}

    public static String extractEventKey(ItemCardDto card) {
        if (card == null) {
            return null;
        }
        return extractEventKey(card.canonicalUrl(), card.metadata(), card.title(), card.rawSummary());
    }

    public static String extractEventKey(String canonicalUrl, Map<String, Object> metadata) {
        return extractEventKey(canonicalUrl, metadata, null, null);
    }

    public static String extractEventKey(String canonicalUrl,
                                         Map<String, Object> metadata,
                                         String title,
                                         String rawSummary) {
        String externalUrl = getMetaString(metadata, "external_url");
        String storyUrl = getMetaString(metadata, "story_url");
        String arxivUrl = firstNonBlank(getMetaString(metadata, "arxiv_url"), getMetaString(metadata, "arxivUrl"));
        String arxivIdMeta = firstNonBlank(getMetaString(metadata, "arxiv_id"), getMetaString(metadata, "arxivId"));

        // Priority 1: ArXiv / Hugging Face Paper ID
        String arxivId = firstNonBlank(
                extractArxivIdFromUrl(canonicalUrl),
                extractArxivIdFromUrl(externalUrl),
                extractArxivIdFromUrl(storyUrl),
                extractArxivIdFromUrl(arxivUrl),
                extractArxivIdFromRaw(arxivIdMeta)
        );
        if (arxivId != null) {
            return "arxiv:" + arxivId;
        }

        // Priority 2: GitHub Repository Identity
        String repoFullName = extractGitHubRepo(getMetaString(metadata, "repo_full_name"), true);
        if (repoFullName == null) {
            repoFullName = extractGitHubRepo(canonicalUrl, false);
        }
        if (repoFullName == null) {
            repoFullName = extractGitHubRepo(externalUrl, false);
        }
        if (repoFullName == null) {
            repoFullName = extractGitHubRepo(storyUrl, false);
        }
        if (repoFullName != null) {
            return "repo:" + repoFullName;
        }

        // Priority 3: Normalized Canonical URL
        String targetUrl = canonicalUrl;
        if (isDiscussionOnlyUrl(canonicalUrl)) {
            String candidateExternal = firstNonBlank(externalUrl, storyUrl);
            if (candidateExternal != null) {
                targetUrl = candidateExternal;
            }
        }
        return normalizeCanonicalUrlKey(targetUrl);
    }

    public static String extractSearchToken(String eventKey) {
        if (eventKey == null || eventKey.isBlank()) {
            return null;
        }
        if (eventKey.startsWith("arxiv:")) {
            return eventKey.substring("arxiv:".length());
        }
        if (eventKey.startsWith("repo:")) {
            return eventKey.substring("repo:".length());
        }
        if (eventKey.startsWith("url:")) {
            String rest = eventKey.substring("url:".length());
            int qIdx = rest.indexOf('?');
            String base = qIdx >= 0 ? rest.substring(0, qIdx) : rest;
            return base.isBlank() ? null : base;
        }
        return null;
    }

    public static String toSqlLikePattern(String token) {
        if (token == null || token.isBlank()) {
            return null;
        }
        String escaped = token
                .replace("\\", "\\\\")
                .replace("%", "\\%")
                .replace("_", "\\_");
        return "%" + escaped + "%";
    }

    public static List<ItemCardDto> clusterItems(List<ItemCardDto> candidates) {
        return clusterItems(candidates, DEFAULT_PROXIMITY_DAYS);
    }

    public static List<ItemCardDto> clusterItems(List<ItemCardDto> candidates, int proximityDays) {
        return clusterItemsWithSiblings(candidates, List.of(), proximityDays);
    }

    public static List<ItemCardDto> clusterItemsWithSiblings(List<ItemCardDto> candidates,
                                                             List<ItemCardDto> externalSiblings,
                                                             int proximityDays) {
        if (candidates == null || candidates.isEmpty()) {
            return List.of();
        }
        long proximityMs = proximityDays > 0 ? Duration.ofDays(proximityDays).toMillis() : Long.MAX_VALUE;

        Map<String, List<ItemCardDto>> groupedByKey = new LinkedHashMap<>();
        List<ItemCardDto> unkeyed = new ArrayList<>();

        for (ItemCardDto card : candidates) {
            if (card == null) {
                continue;
            }
            String key = extractEventKey(card);
            if (key == null) {
                unkeyed.add(card.withClustering(null, 1, 0, List.of(), card.analysis(), card.note()));
            } else {
                groupedByKey.computeIfAbsent(key, k -> new ArrayList<>()).add(card);
            }
        }

        Map<String, List<ItemCardDto>> siblingsByKey = new HashMap<>();
        if (externalSiblings != null && !externalSiblings.isEmpty() && !groupedByKey.isEmpty()) {
            for (ItemCardDto sibling : externalSiblings) {
                if (sibling == null) {
                    continue;
                }
                String sibKey = extractEventKey(sibling);
                if (sibKey == null || !groupedByKey.containsKey(sibKey)) {
                    continue;
                }
                siblingsByKey.computeIfAbsent(sibKey, k -> new ArrayList<>()).add(sibling);
            }
        }

        List<ItemCardDto> result = new ArrayList<>(unkeyed.size() + groupedByKey.size());
        result.addAll(unkeyed);

        for (Map.Entry<String, List<ItemCardDto>> entry : groupedByKey.entrySet()) {
            String eventKey = entry.getKey();
            List<ItemCardDto> bucket = new ArrayList<>(entry.getValue());
            bucket.sort(PRIMARY_CANDIDATE_COMPARATOR);
            List<ItemCardDto> keySiblings = siblingsByKey.getOrDefault(eventKey, List.of());

            List<ItemCardDto> remaining = bucket;
            while (!remaining.isEmpty()) {
                ItemCardDto primary = remaining.get(0);
                Long anchorMs = effectiveTimestampMs(primary);
                List<ItemCardDto> clusterMembers = new ArrayList<>();
                Set<Long> seenIds = new HashSet<>();
                List<ItemCardDto> nextRemaining = new ArrayList<>();
                clusterMembers.add(primary);
                if (primary.id() != null) {
                    seenIds.add(primary.id());
                }

                for (int i = 1; i < remaining.size(); i++) {
                    ItemCardDto other = remaining.get(i);
                    if (withinProximity(anchorMs, effectiveTimestampMs(other), proximityMs)) {
                        clusterMembers.add(other);
                        if (other.id() != null) {
                            seenIds.add(other.id());
                        }
                    } else {
                        nextRemaining.add(other);
                    }
                }

                // Enrich primary cluster with eligible 14-day cross-source siblings without resurrecting them as primaries
                for (ItemCardDto sibling : keySiblings) {
                    if (sibling.id() != null && seenIds.contains(sibling.id())) {
                        continue;
                    }
                    if (!withinProximity(anchorMs, effectiveTimestampMs(sibling), proximityMs)) {
                        continue;
                    }
                    clusterMembers.add(sibling);
                    if (sibling.id() != null) {
                        seenIds.add(sibling.id());
                    }
                }

                result.add(buildClusteredCard(primary, clusterMembers, eventKey));
                remaining = nextRemaining;
            }
        }

        return result;
    }

    public static ItemDetailDto enrichItemDetail(ItemDetailDto target,
                                                 List<ItemCardDto> candidateSiblings,
                                                 int proximityDays) {
        if (target == null) {
            return null;
        }
        String eventKey = extractEventKey(target.canonicalUrl(), target.metadata(), target.title(), target.rawSummary());
        if (eventKey == null) {
            return target.withClustering(null, 1, 0, List.of(), target.analysis());
        }

        long proximityMs = proximityDays > 0 ? Duration.ofDays(proximityDays).toMillis() : Long.MAX_VALUE;
        Long anchorMs = effectiveTimestampMs(target.publishedAt(), target.fetchedAt());

        List<ItemCardDto> matchedSiblings = new ArrayList<>();
        if (candidateSiblings != null) {
            for (ItemCardDto candidate : candidateSiblings) {
                if (candidate == null || Objects.equals(candidate.id(), target.id())) {
                    continue;
                }
                String candKey = extractEventKey(candidate);
                if (!eventKey.equals(candKey)) {
                    continue;
                }
                if (!withinProximity(anchorMs, effectiveTimestampMs(candidate), proximityMs)) {
                    continue;
                }
                matchedSiblings.add(candidate);
            }
        }

        if (matchedSiblings.isEmpty()) {
            return target.withClustering(eventKey, 1, 0, List.of(), target.analysis());
        }

        Set<String> distinctSources = new LinkedHashSet<>();
        distinctSources.add(sourceIdentity(target.sourceId(), target.sourceName()));
        for (ItemCardDto sibling : matchedSiblings) {
            distinctSources.add(sourceIdentity(sibling.sourceId(), sibling.sourceName()));
        }

        int resonanceCount = Math.max(1, distinctSources.size());
        int resonanceBoost = computeResonanceBoost(resonanceCount, target.analysis());
        AnalysisDto boostedAnalysis = applyResonanceBoost(target.analysis(), resonanceBoost);
        String targetSourceIdentity = sourceIdentity(target.sourceId(), target.sourceName());
        List<RelatedSignalDto> relatedSignals = buildRelatedSignals(targetSourceIdentity, matchedSiblings);

        return target.withClustering(eventKey, resonanceCount, resonanceBoost, relatedSignals, boostedAnalysis);
    }

    public static int computeResonanceBoost(int resonanceCount, AnalysisDto analysis) {
        if (analysis == null || analysis.score() == null || isSkip(analysis)) {
            return 0;
        }
        if (resonanceCount >= 3) {
            return 6;
        }
        if (resonanceCount == 2) {
            return 3;
        }
        return 0;
    }

    public static AnalysisDto applyResonanceBoost(AnalysisDto analysis, int resonanceBoost) {
        if (analysis == null || analysis.score() == null || resonanceBoost <= 0 || isSkip(analysis)) {
            return analysis;
        }
        int baseScore = analysis.score();
        int effectiveScore = baseScore > MAX_BOOSTED_SCORE
                ? baseScore
                : Math.min(MAX_BOOSTED_SCORE, baseScore + resonanceBoost);
        String effectiveVerdict = analysis.verdict();
        if (effectiveScore >= MUST_READ_SCORE_THRESHOLD) {
            effectiveVerdict = "must_read";
        }
        return new AnalysisDto(
                analysis.oneLiner(),
                analysis.titleZh(),
                analysis.titleEn(),
                analysis.summaryZh(),
                analysis.summaryEn(),
                analysis.highlightsZh(),
                analysis.highlightsEn(),
                effectiveVerdict,
                effectiveScore,
                analysis.highlights(),
                analysis.fitScenarios(),
                analysis.tags(),
                analysis.securityReport(),
                analysis.modelName(),
                analysis.analyzedAt()
        );
    }

    private static ItemCardDto buildClusteredCard(ItemCardDto primary,
                                                  List<ItemCardDto> clusterMembers,
                                                  String eventKey) {
        Set<String> distinctSources = new LinkedHashSet<>();
        List<ItemCardDto> siblings = new ArrayList<>(Math.max(0, clusterMembers.size() - 1));
        boolean anySiblingBookmarked = primary.note() != null && primary.note().isBookmarked();

        for (ItemCardDto member : clusterMembers) {
            distinctSources.add(sourceIdentity(member.sourceId(), member.sourceName()));
            if (!Objects.equals(member.id(), primary.id())) {
                siblings.add(member);
                if (member.note() != null && member.note().isBookmarked()) {
                    anySiblingBookmarked = true;
                }
            }
        }

        int resonanceCount = Math.max(1, distinctSources.size());
        int resonanceBoost = computeResonanceBoost(resonanceCount, primary.analysis());
        AnalysisDto boostedAnalysis = applyResonanceBoost(primary.analysis(), resonanceBoost);
        String primarySourceIdentity = sourceIdentity(primary.sourceId(), primary.sourceName());
        List<RelatedSignalDto> relatedSignals = buildRelatedSignals(primarySourceIdentity, siblings);

        NoteDto effectiveNote = primary.note();
        if (effectiveNote != null && !effectiveNote.isBookmarked() && anySiblingBookmarked) {
            effectiveNote = new NoteDto(
                    true,
                    effectiveNote.isRead(),
                    effectiveNote.noteMarkdown(),
                    effectiveNote.updatedAt()
            );
        }

        return primary.withClustering(
                eventKey,
                resonanceCount,
                resonanceBoost,
                relatedSignals,
                boostedAnalysis,
                effectiveNote
        );
    }

    private static List<RelatedSignalDto> buildRelatedSignals(String primarySourceIdentity,
                                                              List<ItemCardDto> siblings) {
        if (siblings == null || siblings.isEmpty()) {
            return List.of();
        }
        List<ItemCardDto> sorted = new ArrayList<>(siblings);
        sorted.sort(RELATED_SIGNAL_COMPARATOR);

        List<ItemCardDto> prioritized = new ArrayList<>(Math.min(MAX_RELATED_SIGNALS, sorted.size()));
        Set<String> seenSources = new HashSet<>();
        if (primarySourceIdentity != null) {
            seenSources.add(primarySourceIdentity);
        }
        Set<Long> selectedIds = new HashSet<>();

        // Pass 1: distinct sources (excluding primary's source) first so every platform is represented
        for (ItemCardDto sibling : sorted) {
            if (prioritized.size() >= MAX_RELATED_SIGNALS) {
                break;
            }
            String srcKey = sourceIdentity(sibling.sourceId(), sibling.sourceName());
            if (seenSources.add(srcKey)) {
                prioritized.add(sibling);
                if (sibling.id() != null) {
                    selectedIds.add(sibling.id());
                }
            }
        }

        // Pass 2: remaining siblings in score DESC, publishedAt DESC order up to cap
        for (ItemCardDto sibling : sorted) {
            if (prioritized.size() >= MAX_RELATED_SIGNALS) {
                break;
            }
            if (sibling.id() != null && selectedIds.contains(sibling.id())) {
                continue;
            }
            prioritized.add(sibling);
            if (sibling.id() != null) {
                selectedIds.add(sibling.id());
            }
        }

        return prioritized.stream()
                .map(s -> new RelatedSignalDto(
                        s.id(),
                        s.sourceId(),
                        s.sourceName(),
                        s.provenance(),
                        s.title(),
                        s.titleZh(),
                        s.canonicalUrl(),
                        s.publishedAt() != null ? s.publishedAt() : s.fetchedAt(),
                        s.analysis() != null ? s.analysis().score() : null
                ))
                .toList();
    }

    private static final Comparator<ItemCardDto> PRIMARY_CANDIDATE_COMPARATOR = (a, b) -> {
        // 1. Non-skip before skip
        int skipCmp = Boolean.compare(isSkip(a.analysis()), isSkip(b.analysis()));
        if (skipCmp != 0) {
            return skipCmp;
        }
        // 2. Highest base score
        int scoreA = a.analysis() != null && a.analysis().score() != null ? a.analysis().score() : -1;
        int scoreB = b.analysis() != null && b.analysis().score() != null ? b.analysis().score() : -1;
        int scoreCmp = Integer.compare(scoreB, scoreA);
        if (scoreCmp != 0) {
            return scoreCmp;
        }
        // 3. Bilingual completeness (titleZh + summaryZh) when scores tie
        int bilingualCmp = Integer.compare(hasBilingual(b) ? 1 : 0, hasBilingual(a) ? 1 : 0);
        if (bilingualCmp != 0) {
            return bilingualCmp;
        }
        // 4. Highest stars
        int starsCmp = Long.compare(extractStars(b.metadata()), extractStars(a.metadata()));
        if (starsCmp != 0) {
            return starsCmp;
        }
        // 5. Richest provenance
        int provCmp = Integer.compare(provenanceRank(b), provenanceRank(a));
        if (provCmp != 0) {
            return provCmp;
        }
        // 6. Newest publishedAt (fallback fetchedAt)
        long tsA = Optional.ofNullable(effectiveTimestampMs(a)).orElse(Long.MIN_VALUE);
        long tsB = Optional.ofNullable(effectiveTimestampMs(b)).orElse(Long.MIN_VALUE);
        int tsCmp = Long.compare(tsB, tsA);
        if (tsCmp != 0) {
            return tsCmp;
        }
        // 7. Highest id
        long idA = a.id() != null ? a.id() : Long.MIN_VALUE;
        long idB = b.id() != null ? b.id() : Long.MIN_VALUE;
        return Long.compare(idB, idA);
    };

    private static final Comparator<ItemCardDto> RELATED_SIGNAL_COMPARATOR = (a, b) -> {
        int scoreA = a.analysis() != null && a.analysis().score() != null ? a.analysis().score() : -1;
        int scoreB = b.analysis() != null && b.analysis().score() != null ? b.analysis().score() : -1;
        int scoreCmp = Integer.compare(scoreB, scoreA);
        if (scoreCmp != 0) {
            return scoreCmp;
        }
        long tsA = Optional.ofNullable(effectiveTimestampMs(a)).orElse(Long.MIN_VALUE);
        long tsB = Optional.ofNullable(effectiveTimestampMs(b)).orElse(Long.MIN_VALUE);
        int tsCmp = Long.compare(tsB, tsA);
        if (tsCmp != 0) {
            return tsCmp;
        }
        long idA = a.id() != null ? a.id() : Long.MIN_VALUE;
        long idB = b.id() != null ? b.id() : Long.MIN_VALUE;
        return Long.compare(idB, idA);
    };

    private static boolean isSkip(AnalysisDto analysis) {
        return analysis != null && analysis.verdict() != null && "skip".equalsIgnoreCase(analysis.verdict().trim());
    }

    private static boolean hasBilingual(ItemCardDto card) {
        return card.titleZh() != null && !card.titleZh().isBlank()
                && card.summaryZh() != null && !card.summaryZh().isBlank();
    }

    private static long extractStars(Map<String, Object> metadata) {
        if (metadata == null || metadata.isEmpty()) {
            return 0L;
        }
        Object raw = metadata.containsKey("stars") ? metadata.get("stars") : metadata.get("stargazers_count");
        if (raw instanceof Number n) {
            return Math.max(0L, n.longValue());
        }
        if (raw instanceof String s && !s.isBlank()) {
            try {
                return Math.max(0L, Long.parseLong(s.trim()));
            } catch (NumberFormatException ignored) {
                return 0L;
            }
        }
        return 0L;
    }

    private static int provenanceRank(ItemCardDto card) {
        String prov = card.provenance() != null ? card.provenance().trim().toLowerCase(Locale.ROOT) : "";
        String metaSourceType = getMetaString(card.metadata(), "source_type");
        if ("hf_papers".equalsIgnoreCase(metaSourceType)) {
            return 4;
        }
        return switch (prov) {
            case "official", "lab_blog" -> 5;
            case "github_radar", "hf_papers" -> 4;
            case "engineering_blog" -> 3;
            case "show_hn", "lobsters", "community" -> 2;
            default -> 1;
        };
    }

    private static String sourceIdentity(Long sourceId, String sourceName) {
        if (sourceId != null) {
            return "id:" + sourceId;
        }
        if (sourceName != null && !sourceName.isBlank()) {
            return "name:" + sourceName.trim().toLowerCase(Locale.ROOT);
        }
        return "manual";
    }

    private static Long effectiveTimestampMs(ItemCardDto card) {
        return effectiveTimestampMs(card.publishedAt(), card.fetchedAt());
    }

    private static Long effectiveTimestampMs(OffsetDateTime publishedAt, OffsetDateTime fetchedAt) {
        OffsetDateTime effective = publishedAt != null ? publishedAt : fetchedAt;
        return effective != null ? effective.toInstant().toEpochMilli() : null;
    }

    private static boolean withinProximity(Long anchorMs, Long otherMs, long proximityMs) {
        if (anchorMs == null || otherMs == null || proximityMs == Long.MAX_VALUE) {
            return true;
        }
        return Math.abs(anchorMs - otherMs) <= proximityMs;
    }

    private static String extractArxivIdFromUrl(String rawUrl) {
        if (rawUrl == null || rawUrl.isBlank()) {
            return null;
        }
        Matcher m = ARXIV_URL_PATTERN.matcher(rawUrl.trim());
        if (m.find()) {
            return m.group(1);
        }
        return null;
    }

    private static String extractArxivIdFromRaw(String rawId) {
        if (rawId == null || rawId.isBlank()) {
            return null;
        }
        Matcher m = ARXIV_ID_PATTERN.matcher(rawId.trim());
        if (m.matches()) {
            return m.group(1);
        }
        return null;
    }

    private static String extractGitHubRepo(String raw, boolean allowBareFullName) {
        if (raw == null || raw.isBlank()) {
            return null;
        }
        String trimmed = stripTrailingSlashes(raw.trim());
        if (trimmed.isEmpty()) {
            return null;
        }

        if (allowBareFullName && !trimmed.startsWith("http://") && !trimmed.startsWith("https://")) {
            Matcher bare = REPO_FULL_NAME_PATTERN.matcher(trimmed);
            if (bare.matches()) {
                String owner = bare.group(1);
                String repo = stripGitSuffix(bare.group(2));
                if (!owner.isEmpty() && !repo.isEmpty()
                        && !NON_REPO_ROOTS.contains(owner.toLowerCase(Locale.ROOT))) {
                    return (owner + "/" + repo).toLowerCase(Locale.ROOT);
                }
                return null;
            }
        }

        String candidate = trimmed;
        if (!candidate.startsWith("http://") && !candidate.startsWith("https://")) {
            if (candidate.toLowerCase(Locale.ROOT).startsWith("github.com/")
                    || candidate.toLowerCase(Locale.ROOT).startsWith("www.github.com/")) {
                candidate = "https://" + candidate;
            } else {
                return null;
            }
        }

        URI uri = parseSafeUri(candidate);
        if (uri == null || uri.getHost() == null) {
            return null;
        }
        String host = uri.getHost().toLowerCase(Locale.ROOT);
        if (!"github.com".equals(host) && !"www.github.com".equals(host)) {
            return null;
        }
        String path = uri.getPath();
        if (path == null || path.isBlank()) {
            return null;
        }
        String[] segments = path.replaceAll("^/+", "").split("/");
        if (segments.length < 2) {
            return null;
        }
        String owner = segments[0].trim();
        String repo = stripGitSuffix(segments[1].trim());
        if (owner.isEmpty() || repo.isEmpty()) {
            return null;
        }
        if (!GITHUB_REPO_SEGMENT_PATTERN.matcher(owner).matches()
                || !GITHUB_REPO_SEGMENT_PATTERN.matcher(repo).matches()) {
            return null;
        }
        if (NON_REPO_ROOTS.contains(owner.toLowerCase(Locale.ROOT))) {
            return null;
        }
        return (owner + "/" + repo).toLowerCase(Locale.ROOT);
    }

    private static boolean isDiscussionOnlyUrl(String rawUrl) {
        if (rawUrl == null || rawUrl.isBlank()) {
            return false;
        }
        URI uri = parseSafeUri(ensureScheme(rawUrl.trim()));
        if (uri == null || uri.getHost() == null) {
            return false;
        }
        String host = stripWww(uri.getHost().toLowerCase(Locale.ROOT));
        String path = uri.getPath() != null ? uri.getPath() : "";
        return ("news.ycombinator.com".equals(host) && path.startsWith("/item"))
                || ("lobste.rs".equals(host) && path.startsWith("/s/"));
    }

    private static String normalizeCanonicalUrlKey(String rawUrl) {
        if (rawUrl == null || rawUrl.isBlank()) {
            return null;
        }
        URI uri = parseSafeUri(ensureScheme(rawUrl.trim()));
        if (uri == null || uri.getHost() == null || uri.getHost().isBlank()) {
            return null;
        }
        String host = stripWww(uri.getHost().toLowerCase(Locale.ROOT));
        if (host.isEmpty()) {
            return null;
        }
        String portPart = (uri.getPort() > 0 && uri.getPort() != 80 && uri.getPort() != 443)
                ? ":" + uri.getPort()
                : "";
        String rawPath = uri.getRawPath() != null ? uri.getRawPath() : "";
        String cleanPath = stripTrailingSlashes(rawPath);
        String sortedQuery = buildSortedCleanQuery(uri.getRawQuery());

        StringBuilder sb = new StringBuilder("url:").append(host).append(portPart).append(cleanPath);
        if (!sortedQuery.isEmpty()) {
            sb.append('?').append(sortedQuery);
        }
        return sb.toString();
    }

    private static String buildSortedCleanQuery(String rawQuery) {
        if (rawQuery == null || rawQuery.isBlank()) {
            return "";
        }
        List<String[]> pairs = new ArrayList<>();
        for (String param : rawQuery.split("&")) {
            if (param.isEmpty()) {
                continue;
            }
            int eqIdx = param.indexOf('=');
            String key = eqIdx >= 0 ? param.substring(0, eqIdx) : param;
            String lowerKey = key.toLowerCase(Locale.ROOT);
            if (lowerKey.startsWith("utm_") || TRACKING_PARAMS.contains(lowerKey)) {
                continue;
            }
            pairs.add(new String[]{lowerKey, param});
        }
        if (pairs.isEmpty()) {
            return "";
        }
        pairs.sort((a, b) -> {
            int keyCmp = a[0].compareTo(b[0]);
            return keyCmp != 0 ? keyCmp : a[1].compareTo(b[1]);
        });
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < pairs.size(); i++) {
            if (i > 0) {
                sb.append('&');
            }
            sb.append(pairs.get(i)[1]);
        }
        return sb.toString();
    }

    private static URI parseSafeUri(String value) {
        try {
            return URI.create(value);
        } catch (IllegalArgumentException e) {
            try {
                return URI.create(value.replace(" ", "%20"));
            } catch (IllegalArgumentException ignored) {
                return null;
            }
        }
    }

    private static String ensureScheme(String raw) {
        if (raw.regionMatches(true, 0, "http://", 0, 7)
                || raw.regionMatches(true, 0, "https://", 0, 8)) {
            return raw;
        }
        return "https://" + raw;
    }

    private static String stripWww(String host) {
        return host.startsWith("www.") ? host.substring(4) : host;
    }

    private static String stripGitSuffix(String repo) {
        if (repo.toLowerCase(Locale.ROOT).endsWith(".git")) {
            return repo.substring(0, repo.length() - 4);
        }
        return repo;
    }

    private static String stripTrailingSlashes(String value) {
        if (value == null || value.isEmpty()) {
            return "";
        }
        int end = value.length();
        while (end > 0 && value.charAt(end - 1) == '/') {
            end--;
        }
        return value.substring(0, end);
    }

    private static String getMetaString(Map<String, Object> metadata, String key) {
        if (metadata == null || key == null) {
            return null;
        }
        Object value = metadata.get(key);
        if (value instanceof String s && !s.isBlank()) {
            return s.trim();
        }
        return null;
    }

    private static String firstNonBlank(String... values) {
        for (String v : values) {
            if (v != null && !v.isBlank()) {
                return v.trim();
            }
        }
        return null;
    }
}
