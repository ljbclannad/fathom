package dev.fathom.service;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import dev.fathom.auth.UnauthorizedException;
import dev.fathom.dto.ApiDtos;
import dev.fathom.dto.ApiDtos.*;
import dev.fathom.entity.ItemAnalysisEntity;
import dev.fathom.entity.ItemEntity;
import dev.fathom.entity.SourceEntity;
import dev.fathom.entity.UserNoteEntity;
import dev.fathom.mapper.ItemAnalysisMapper;
import dev.fathom.mapper.ItemMapper;
import dev.fathom.mapper.SourceMapper;
import dev.fathom.mapper.UserNoteMapper;
import dev.fathom.model.SecurityReport;
import org.springframework.stereotype.Service;

import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.*;
import java.util.function.Function;
import java.util.stream.Collectors;

@Service
public class FathomQueryService {

    public static final Map<String, String[]> PACK_CATALOG = new LinkedHashMap<>();

    static {
        PACK_CATALOG.put("ai_agent", new String[]{
                "AI Agent / Skill / Harness",
                "Portable SKILL.md modules, MCP servers, coding agents, and execution harnesses."
        });
        PACK_CATALOG.put("ai_engineering", new String[]{
                "AI Engineering",
                "Production LLM engineering blogs, evals, context budgets, and high-signal HN threads."
        });
        PACK_CATALOG.put("oss_design", new String[]{
                "Show HN & OSS Design",
                "Crafted developer tools, Show HN launches, and fast-growing open-source architectures."
        });
    }

    public static final int DEFAULT_FEED_LIMIT = 40;
    public static final int MAX_FEED_LIMIT = 100;
    public static final int DEFAULT_TAG_STATS_DAYS = 7;
    public static final int DEFAULT_TAG_STATS_LIMIT = 10;
    public static final int MAX_TAG_STATS_LIMIT = 30;
    public static final int MIN_WINDOW_TAG_COUNT = 3;
    public static final int DEFAULT_WEEKLY_DAYS = 7;
    public static final int MIN_WEEKLY_DAYS = 1;
    public static final int MAX_WEEKLY_DAYS = 30;
    public static final int DEFAULT_WEEKLY_LIMIT = 10;
    public static final int MIN_WEEKLY_LIMIT = 1;
    public static final int MAX_WEEKLY_LIMIT = 20;
    public static final int MAX_WEEKLY_CANDIDATE_WINDOW = 80;
    public static final int MAX_SIBLING_LOOKBACK_LIMIT = 600;
    public static final Set<String> GENERIC_FILLER_TAGS = Set.of("article", "repo", "release", "github", "news");

    private final SourceMapper sourceMapper;
    private final ItemMapper itemMapper;
    private final ItemAnalysisMapper analysisMapper;
    private final UserNoteMapper noteMapper;

    public FathomQueryService(SourceMapper sourceMapper,
                              ItemMapper itemMapper,
                              ItemAnalysisMapper analysisMapper,
                              UserNoteMapper noteMapper) {
        this.sourceMapper = sourceMapper;
        this.itemMapper = itemMapper;
        this.analysisMapper = analysisMapper;
        this.noteMapper = noteMapper;
    }

    public List<ItemCardDto> listFeed(String packCode,
                                      String contentType,
                                      String verdict,
                                      String riskLevel,
                                      String query,
                                      Boolean bookmarkedOnly,
                                      Boolean unreadOnly,
                                      int limit,
                                      Long userId) {
        return listFeed(packCode, null, contentType, verdict, riskLevel, query, bookmarkedOnly, unreadOnly, limit, userId, "score");
    }

    public List<ItemCardDto> listFeed(String packCode,
                                      Long sourceId,
                                      String contentType,
                                      String verdict,
                                      String riskLevel,
                                      String query,
                                      Boolean bookmarkedOnly,
                                      Boolean unreadOnly,
                                      int limit,
                                      Long userId) {
        return listFeed(packCode, sourceId, contentType, verdict, riskLevel, query, bookmarkedOnly, unreadOnly, limit, userId, "score");
    }

    public List<ItemCardDto> listFeed(String packCode,
                                      Long sourceId,
                                      String contentType,
                                      String verdict,
                                      String riskLevel,
                                      String query,
                                      Boolean bookmarkedOnly,
                                      Boolean unreadOnly,
                                      int limit,
                                      Long userId,
                                      String sort) {
        return listFeed(packCode, sourceId, contentType, verdict, riskLevel, query, bookmarkedOnly, unreadOnly, limit, userId, sort, null, null);
    }

    public List<ItemCardDto> listFeed(String packCode,
                                      Long sourceId,
                                      String contentType,
                                      String verdict,
                                      String riskLevel,
                                      String query,
                                      Boolean bookmarkedOnly,
                                      Boolean unreadOnly,
                                      int limit,
                                      Long userId,
                                      String sort,
                                      Integer days,
                                      Boolean excludeSkip) {
        return listFeed(packCode, sourceId, contentType, verdict, riskLevel, query, bookmarkedOnly, unreadOnly,
                Integer.valueOf(limit), userId, sort, days, excludeSkip, null, 0);
    }

    public List<ItemCardDto> listFeed(String packCode,
                                      Long sourceId,
                                      String contentType,
                                      String verdict,
                                      String riskLevel,
                                      String query,
                                      Boolean bookmarkedOnly,
                                      Boolean unreadOnly,
                                      Integer limit,
                                      Long userId,
                                      String sort,
                                      Integer days,
                                      Boolean excludeSkip,
                                      String tag,
                                      Integer offset) {
        return listFeed(
                packCode, sourceId, contentType, verdict, riskLevel, query,
                bookmarkedOnly, unreadOnly, limit, userId, sort, days, excludeSkip,
                tag, offset, null
        );
    }

    public List<ItemCardDto> listFeed(String packCode,
                                      Long sourceId,
                                      String contentType,
                                      String verdict,
                                      String riskLevel,
                                      String query,
                                      Boolean bookmarkedOnly,
                                      Boolean unreadOnly,
                                      Integer limit,
                                      Long userId,
                                      String sort,
                                      Integer days,
                                      Boolean excludeSkip,
                                      String tag,
                                      Integer offset,
                                      Boolean cluster) {
        return listFeedInternal(
                packCode, sourceId, contentType, verdict, riskLevel, query,
                bookmarkedOnly, unreadOnly, limit, userId, sort, days, excludeSkip,
                tag, offset, cluster, MAX_FEED_LIMIT
        );
    }

    public List<ItemCardDto> listLibraryFeed(String packCode, String query, String sort, int limit, Long userId) {
        return listFeedInternal(
                packCode, null, null, null, null, query,
                Boolean.TRUE, null, limit, userId, sort, null, null,
                null, 0, Boolean.FALSE, 300
        );
    }

    public static int normalizeFeedLimit(Integer limit) {
        if (limit == null) {
            return DEFAULT_FEED_LIMIT;
        }
        return Math.max(1, Math.min(limit, MAX_FEED_LIMIT));
    }

    public static int normalizeFeedOffset(Integer offset) {
        if (offset == null) {
            return 0;
        }
        return Math.max(0, offset);
    }

    public static int normalizeTagStatsDays(Integer days) {
        if (days == null || days <= 0) {
            return DEFAULT_TAG_STATS_DAYS;
        }
        return Math.min(days, 36500);
    }

    public static int normalizeTagStatsLimit(Integer limit) {
        if (limit == null) {
            return DEFAULT_TAG_STATS_LIMIT;
        }
        return Math.max(1, Math.min(limit, MAX_TAG_STATS_LIMIT));
    }

    public static int normalizeWeeklyDays(Integer days) {
        if (days == null) {
            return DEFAULT_WEEKLY_DAYS;
        }
        return Math.max(MIN_WEEKLY_DAYS, Math.min(days, MAX_WEEKLY_DAYS));
    }

    public static int normalizeWeeklyDays(String raw) {
        if (raw == null || raw.isBlank()) {
            return DEFAULT_WEEKLY_DAYS;
        }
        try {
            return normalizeWeeklyDays(Integer.parseInt(raw.trim()));
        } catch (NumberFormatException e) {
            return DEFAULT_WEEKLY_DAYS;
        }
    }

    public static int normalizeWeeklyLimit(Integer limit) {
        if (limit == null) {
            return DEFAULT_WEEKLY_LIMIT;
        }
        return Math.max(MIN_WEEKLY_LIMIT, Math.min(limit, MAX_WEEKLY_LIMIT));
    }

    public static int normalizeWeeklyLimit(String raw) {
        if (raw == null || raw.isBlank()) {
            return DEFAULT_WEEKLY_LIMIT;
        }
        try {
            return normalizeWeeklyLimit(Integer.parseInt(raw.trim()));
        } catch (NumberFormatException e) {
            return DEFAULT_WEEKLY_LIMIT;
        }
    }

    public static String normalizeWeeklyPack(String pack) {
        if (pack == null) {
            return null;
        }
        String trimmed = pack.trim();
        if (trimmed.isEmpty() || "all".equalsIgnoreCase(trimmed)) {
            return null;
        }
        return trimmed;
    }

    public WeeklyTopDto getWeeklyTop(int days, int limit, String pack, Long userId) {
        return getWeeklyTop(Integer.valueOf(days), Integer.valueOf(limit), pack, userId);
    }

    public WeeklyTopDto getWeeklyTop(Integer days, Integer limit, String pack, Long userId) {
        int effectiveDays = normalizeWeeklyDays(days);
        int effectiveLimit = normalizeWeeklyLimit(limit);
        String normalizedPack = normalizeWeeklyPack(pack);

        OffsetDateTime now = OffsetDateTime.now(ZoneOffset.UTC);
        OffsetDateTime weekStart = now.minusDays(effectiveDays);

        List<ItemEntity> items = itemMapper.selectList(
                new LambdaQueryWrapper<ItemEntity>()
                        .orderByDesc(ItemEntity::getPublishedAt)
                        .orderByDesc(ItemEntity::getFetchedAt)
        );
        if (items.isEmpty()) {
            return new WeeklyTopDto(
                    effectiveDays,
                    effectiveLimit,
                    normalizedPack,
                    weekStart,
                    now,
                    now,
                    0L,
                    0L,
                    0L,
                    List.of(),
                    List.of()
            );
        }

        Map<Long, SourceEntity> sourcesById = sourceMapper.selectList(null).stream()
                .collect(Collectors.toMap(SourceEntity::getId, Function.identity(), (a, b) -> a));
        Map<Long, ItemAnalysisEntity> analysesByItemId = analysisMapper.selectList(null).stream()
                .collect(Collectors.toMap(ItemAnalysisEntity::getItemId, Function.identity(), (a, b) -> a));
        Map<Long, UserNoteEntity> notesByItemId = loadNotesByItemId(userId);

        long totalSignals = 0L;
        long mustReadCount = 0L;
        long analyzedCount = 0L;
        Map<String, Long> packCounts = new HashMap<>();
        List<ItemCardDto> candidates = new ArrayList<>();

        for (ItemEntity item : items) {
            if (item == null) {
                continue;
            }
            OffsetDateTime effectiveTime = item.getPublishedAt() != null ? item.getPublishedAt() : item.getFetchedAt();
            if (effectiveTime == null || effectiveTime.isBefore(weekStart)) {
                continue;
            }

            SourceEntity source = item.getSourceId() != null ? sourcesById.get(item.getSourceId()) : null;
            String itemPack = resolveItemPack(item, source);
            if (normalizedPack != null && !normalizedPack.equalsIgnoreCase(itemPack)) {
                continue;
            }

            totalSignals++;

            ItemAnalysisEntity analysis = analysesByItemId.get(item.getId());
            boolean isSkip = false;
            if (analysis != null) {
                analyzedCount++;
                String verdict = analysis.getVerdict();
                isSkip = "skip".equalsIgnoreCase(verdict);
                boolean isMustRead = "must_read".equalsIgnoreCase(verdict)
                        || (!isSkip && analysis.getScore() != null && analysis.getScore() >= 80);
                if (isMustRead) {
                    mustReadCount++;
                }
            }

            if (!isSkip) {
                packCounts.merge(itemPack, 1L, Long::sum);
                UserNoteEntity note = notesByItemId.get(item.getId());
                candidates.add(ApiDtos.toCard(item, source, analysis, note));
            }
        }

        List<WeeklyPackCountDto> packBreakdown = packCounts.entrySet().stream()
                .sorted(Comparator.<Map.Entry<String, Long>>comparingLong(Map.Entry::getValue).reversed()
                        .thenComparing(Map.Entry::getKey))
                .map(e -> new WeeklyPackCountDto(e.getKey(), e.getValue()))
                .toList();

        candidates.sort(feedComparator("score"));
        int candidateWindow = Math.min(Math.max(effectiveLimit * 4, 20), MAX_WEEKLY_CANDIDATE_WINDOW);
        List<ItemCardDto> candidateSlice = candidates.size() > candidateWindow
                ? candidates.subList(0, candidateWindow)
                : candidates;
        int proximityDays = Math.max(EventClustering.DEFAULT_PROXIMITY_DAYS, effectiveDays);
        OffsetDateTime lookbackStart = now.minusDays(proximityDays);
        List<ItemCardDto> siblingPool = collectRecentResonanceSiblings(
                items, sourcesById, analysesByItemId, candidateSlice, lookbackStart, 60
        );
        List<ItemCardDto> topItems = clusterWeeklyItems(candidateSlice, siblingPool, effectiveLimit, proximityDays);

        return new WeeklyTopDto(
                effectiveDays,
                effectiveLimit,
                normalizedPack,
                weekStart,
                now,
                now,
                totalSignals,
                mustReadCount,
                analyzedCount,
                packBreakdown,
                topItems
        );
    }

    public static List<ItemCardDto> deduplicateWeeklyItems(List<ItemCardDto> orderedCandidates, int limit) {
        return clusterWeeklyItems(orderedCandidates, limit, EventClustering.DEFAULT_PROXIMITY_DAYS);
    }

    public static List<ItemCardDto> clusterWeeklyItems(List<ItemCardDto> orderedCandidates, int limit, int proximityDays) {
        return clusterWeeklyItems(orderedCandidates, List.of(), limit, proximityDays);
    }

    public static List<ItemCardDto> clusterWeeklyItems(List<ItemCardDto> orderedCandidates,
                                                       List<ItemCardDto> externalSiblings,
                                                       int limit,
                                                       int proximityDays) {
        if (orderedCandidates == null || orderedCandidates.isEmpty() || limit <= 0) {
            return List.of();
        }
        List<ItemCardDto> clustered = new ArrayList<>(
                EventClustering.clusterItemsWithSiblings(orderedCandidates, externalSiblings, proximityDays)
        );
        clustered.sort(feedComparator("score"));
        if (clustered.size() <= limit) {
            return clustered;
        }
        return new ArrayList<>(clustered.subList(0, limit));
    }

    private List<ItemCardDto> collectRecentResonanceSiblings(List<ItemEntity> allItems,
                                                             Map<Long, SourceEntity> sourcesById,
                                                             Map<Long, ItemAnalysisEntity> analysesByItemId,
                                                             List<ItemCardDto> primaryCandidates,
                                                             OffsetDateTime lookbackStart,
                                                             int maxKeys) {
        if (allItems == null || allItems.isEmpty() || primaryCandidates == null || primaryCandidates.isEmpty() || maxKeys <= 0) {
            return List.of();
        }
        Set<String> targetEventKeys = new LinkedHashSet<>();
        for (ItemCardDto card : primaryCandidates) {
            if (targetEventKeys.size() >= maxKeys) {
                break;
            }
            if (card == null) {
                continue;
            }
            String eventKey = card.eventKey() != null ? card.eventKey() : EventClustering.extractEventKey(card);
            if (eventKey != null && !eventKey.isBlank()) {
                targetEventKeys.add(eventKey);
            }
        }
        if (targetEventKeys.isEmpty()) {
            return List.of();
        }

        List<ItemCardDto> siblings = new ArrayList<>();
        for (ItemEntity item : allItems) {
            if (item == null) {
                continue;
            }
            OffsetDateTime effectiveTime = item.getPublishedAt() != null ? item.getPublishedAt() : item.getFetchedAt();
            if (effectiveTime == null || effectiveTime.isBefore(lookbackStart)) {
                continue;
            }
            String eventKey = EventClustering.extractEventKey(
                    item.getCanonicalUrl(),
                    item.getMetadataJson(),
                    item.getTitle(),
                    item.getRawSummary()
            );
            if (eventKey == null || !targetEventKeys.contains(eventKey)) {
                continue;
            }
            SourceEntity source = item.getSourceId() != null ? sourcesById.get(item.getSourceId()) : null;
            ItemAnalysisEntity analysis = analysesByItemId.get(item.getId());
            siblings.add(ApiDtos.toCard(item, source, analysis, null));
        }

        if (siblings.size() > MAX_SIBLING_LOOKBACK_LIMIT) {
            siblings.sort(Comparator.comparingInt(FathomQueryService::effectiveScore).reversed()
                    .thenComparing(FathomQueryService::effectivePublishedAt, Comparator.nullsLast(Comparator.reverseOrder()))
                    .thenComparing(ItemCardDto::id, Comparator.nullsLast(Comparator.reverseOrder())));
            return new ArrayList<>(siblings.subList(0, MAX_SIBLING_LOOKBACK_LIMIT));
        }
        return siblings;
    }

    public static String resolveWeeklyDedupKey(ItemCardDto card) {
        String eventKey = EventClustering.extractEventKey(card);
        return eventKey != null ? eventKey : "id:" + card.id();
    }

    private List<ItemCardDto> listFeedInternal(String packCode,
                                               Long sourceId,
                                               String contentType,
                                               String verdict,
                                               String riskLevel,
                                               String query,
                                               Boolean bookmarkedOnly,
                                               Boolean unreadOnly,
                                               Integer limit,
                                               Long userId,
                                               String sort,
                                               Integer days,
                                               Boolean excludeSkip,
                                               String tag,
                                               Integer offset,
                                               Boolean cluster,
                                               int maxAllowedLimit) {
        if (userId == null && Boolean.TRUE.equals(bookmarkedOnly)) {
            return List.of();
        }
        List<ItemEntity> items = itemMapper.selectList(
                new LambdaQueryWrapper<ItemEntity>()
                        .orderByDesc(ItemEntity::getPublishedAt)
                        .orderByDesc(ItemEntity::getFetchedAt)
        );
        if (items.isEmpty()) {
            return List.of();
        }

        Map<Long, SourceEntity> sourcesById = sourceMapper.selectList(null).stream()
                .collect(Collectors.toMap(SourceEntity::getId, Function.identity(), (a, b) -> a));
        Map<Long, ItemAnalysisEntity> analysesByItemId = analysisMapper.selectList(null).stream()
                .collect(Collectors.toMap(ItemAnalysisEntity::getItemId, Function.identity(), (a, b) -> a));
        Map<Long, UserNoteEntity> notesByItemId = loadNotesByItemId(userId);

        String q = query == null ? "" : query.trim().toLowerCase(Locale.ROOT);
        String normalizedTag = (tag != null && !tag.isBlank() && !"all".equalsIgnoreCase(tag.trim()))
                ? tag.trim()
                : null;
        int max = limit == null ? DEFAULT_FEED_LIMIT : Math.max(1, Math.min(limit, maxAllowedLimit));
        int safeOffset = normalizeFeedOffset(offset);
        OffsetDateTime cutoff = (days != null && days > 0)
                ? OffsetDateTime.now().minusDays(Math.min(days, 36500))
                : null;
        boolean hideSkip = Boolean.TRUE.equals(excludeSkip);

        List<ItemCardDto> result = new ArrayList<>();
        for (ItemEntity item : items) {
            SourceEntity source = item.getSourceId() != null ? sourcesById.get(item.getSourceId()) : null;
            ItemAnalysisEntity analysis = analysesByItemId.get(item.getId());
            UserNoteEntity note = notesByItemId.get(item.getId());

            String itemPack = source != null
                    ? source.getPackCode()
                    : String.valueOf(item.getMetadataJson().getOrDefault("pack_code", "ai_agent"));

            if (cutoff != null) {
                OffsetDateTime effectiveTime = item.getPublishedAt() != null ? item.getPublishedAt() : item.getFetchedAt();
                if (effectiveTime == null || effectiveTime.isBefore(cutoff)) {
                    continue;
                }
            }
            if (packCode != null && !packCode.isBlank() && !"all".equalsIgnoreCase(packCode)
                    && !packCode.equalsIgnoreCase(itemPack)) {
                continue;
            }
            if (sourceId != null && !sourceId.equals(item.getSourceId())) {
                continue;
            }
            if (contentType != null && !contentType.isBlank() && !"all".equalsIgnoreCase(contentType)
                    && !contentType.equalsIgnoreCase(item.getContentType())) {
                continue;
            }
            if (verdict != null && !verdict.isBlank() && !"all".equalsIgnoreCase(verdict)) {
                if (analysis == null || !verdict.equalsIgnoreCase(analysis.getVerdict())) {
                    continue;
                }
            }
            if (hideSkip && analysis != null && "skip".equalsIgnoreCase(analysis.getVerdict())) {
                continue;
            }
            if (normalizedTag != null) {
                if (analysis == null || analysis.getTagsJson() == null
                        || analysis.getTagsJson().stream().noneMatch(t -> t != null && t.trim().equalsIgnoreCase(normalizedTag))) {
                    continue;
                }
            }
            if (riskLevel != null && !riskLevel.isBlank() && !"all".equalsIgnoreCase(riskLevel)) {
                SecurityReport sr = analysis != null ? analysis.getSecurityReportJson() : null;
                String actualRisk = sr != null ? sr.getRiskLevel() : "low";
                if (!riskLevel.equalsIgnoreCase(actualRisk)) {
                    continue;
                }
            }
            if (Boolean.TRUE.equals(bookmarkedOnly)) {
                if (note == null || !Boolean.TRUE.equals(note.getIsBookmarked())) {
                    continue;
                }
            }
            if (Boolean.TRUE.equals(unreadOnly)) {
                if (note != null && Boolean.TRUE.equals(note.getIsRead())) {
                    continue;
                }
            }
            if (!q.isBlank() && !matchesQuery(item, analysis, note, q)) {
                continue;
            }

            result.add(ApiDtos.toCard(item, source, analysis, note));
        }

        result.sort(feedComparator(sort));

        boolean shouldCluster = (cluster == null || Boolean.TRUE.equals(cluster)) && sourceId == null;
        if (shouldCluster && !result.isEmpty()) {
            int candidateWindow = Math.min(500, Math.max(250, (safeOffset + max) * 3));
            List<ItemCardDto> window = result.size() > candidateWindow
                    ? result.subList(0, candidateWindow)
                    : result;
            int lookbackDays = (days != null && days > EventClustering.DEFAULT_PROXIMITY_DAYS)
                    ? Math.min(days, 30)
                    : EventClustering.DEFAULT_PROXIMITY_DAYS;
            OffsetDateTime lookbackStart = OffsetDateTime.now(ZoneOffset.UTC).minusDays(lookbackDays);
            int maxKeys = Math.min(80, Math.max(60, safeOffset + max + 20));
            List<ItemCardDto> siblingPool = collectRecentResonanceSiblings(
                    items, sourcesById, analysesByItemId, window, lookbackStart, maxKeys
            );
            result = new ArrayList<>(
                    EventClustering.clusterItemsWithSiblings(window, siblingPool, EventClustering.DEFAULT_PROXIMITY_DAYS)
            );
            result.sort(feedComparator(sort));
        }

        if (safeOffset >= result.size()) {
            return List.of();
        }
        int toIndex = Math.min(safeOffset + max, result.size());
        return new ArrayList<>(result.subList(safeOffset, toIndex));
    }

    private static Comparator<ItemCardDto> feedComparator(String sort) {
        Comparator<ItemCardDto> byScoreDesc = Comparator.comparingInt(FathomQueryService::effectiveScore).reversed();
        Comparator<ItemCardDto> byResonanceDesc = Comparator.comparingInt(FathomQueryService::effectiveResonanceCount).reversed();
        Comparator<ItemCardDto> byTractionDesc = Comparator.<ItemCardDto>comparingLong(FathomQueryService::computeTractionRank).reversed();
        Comparator<ItemCardDto> byPublishedAtDesc = Comparator.comparing(
                FathomQueryService::effectivePublishedAt,
                Comparator.nullsLast(Comparator.reverseOrder())
        );
        Comparator<ItemCardDto> byIdDesc = Comparator.comparing(
                ItemCardDto::id,
                Comparator.nullsLast(Comparator.reverseOrder())
        );

        boolean latest = sort != null && "latest".equalsIgnoreCase(sort.trim());
        if (latest) {
            return byPublishedAtDesc.thenComparing(byScoreDesc).thenComparing(byIdDesc);
        }
        return byScoreDesc
                .thenComparing(byResonanceDesc)
                .thenComparing(byTractionDesc)
                .thenComparing(byPublishedAtDesc)
                .thenComparing(byIdDesc);
    }

    private static int effectiveScore(ItemCardDto card) {
        return card.analysis() != null && card.analysis().score() != null ? card.analysis().score() : 0;
    }

    private static int effectiveResonanceCount(ItemCardDto card) {
        return Math.max(1, card.resonanceCount());
    }

    public static long computeTractionRank(ItemCardDto card) {
        return card != null ? computeTractionRank(card.metadata()) : 0L;
    }

    public static long computeTractionRank(Map<String, Object> metadata) {
        if (metadata == null || metadata.isEmpty()) {
            return 0L;
        }
        long stars = Math.max(
                extractNonNegativeLong(metadata.get("stars")),
                extractNonNegativeLong(metadata.get("stargazers_count"))
        );
        long points = Math.max(
                extractNonNegativeLong(metadata.get("points")),
                Math.max(
                        extractNonNegativeLong(metadata.get("hn_points")),
                        extractNonNegativeLong(metadata.get("upvotes"))
                )
        );
        return Math.max(stars, points * 20L);
    }

    private static long extractNonNegativeLong(Object raw) {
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

    private static OffsetDateTime effectivePublishedAt(ItemCardDto card) {
        return card.publishedAt() != null ? card.publishedAt() : card.fetchedAt();
    }

    public Optional<ItemDetailDto> getItemDetail(Long id, Long userId) {
        ItemEntity item = itemMapper.selectById(id);
        if (item == null) {
            return Optional.empty();
        }
        SourceEntity source = item.getSourceId() != null ? sourceMapper.selectById(item.getSourceId()) : null;
        ItemAnalysisEntity analysis = analysisMapper.selectOne(
                new LambdaQueryWrapper<ItemAnalysisEntity>().eq(ItemAnalysisEntity::getItemId, id)
        );
        UserNoteEntity note = userId == null ? null : noteMapper.selectOne(
                new LambdaQueryWrapper<UserNoteEntity>()
                        .eq(UserNoteEntity::getUserId, userId)
                        .eq(UserNoteEntity::getItemId, id)
        );
        ItemDetailDto baseDetail = ApiDtos.toDetail(item, source, analysis, note);
        String eventKey = baseDetail.eventKey();
        if (eventKey == null) {
            return Optional.of(baseDetail);
        }

        String searchToken = EventClustering.extractSearchToken(eventKey);
        String likePattern = EventClustering.toSqlLikePattern(searchToken);
        OffsetDateTime anchor = item.getPublishedAt() != null ? item.getPublishedAt() : item.getFetchedAt();

        LambdaQueryWrapper<ItemEntity> siblingQuery = new LambdaQueryWrapper<ItemEntity>()
                .ne(ItemEntity::getId, id);
        if (anchor != null) {
            siblingQuery.apply(
                    "COALESCE(published_at, fetched_at) BETWEEN {0} AND {1}",
                    anchor.minusDays(EventClustering.DEFAULT_PROXIMITY_DAYS),
                    anchor.plusDays(EventClustering.DEFAULT_PROXIMITY_DAYS)
            );
        }
        if (likePattern != null) {
            siblingQuery.apply(
                    "(canonical_url ILIKE {0} ESCAPE '\\\\' OR COALESCE(metadata_json::text, '') ILIKE {0} ESCAPE '\\\\')",
                    likePattern
            );
        }
        siblingQuery.last("LIMIT 50");

        List<ItemEntity> candidateEntities = itemMapper.selectList(siblingQuery);
        if (candidateEntities == null || candidateEntities.isEmpty()) {
            return Optional.of(baseDetail);
        }

        List<ItemEntity> exactSiblings = new ArrayList<>();
        for (ItemEntity candidate : candidateEntities) {
            if (candidate == null || Objects.equals(candidate.getId(), id)) {
                continue;
            }
            String candKey = EventClustering.extractEventKey(
                    candidate.getCanonicalUrl(),
                    candidate.getMetadataJson(),
                    candidate.getTitle(),
                    candidate.getRawSummary()
            );
            if (eventKey.equals(candKey)) {
                exactSiblings.add(candidate);
            }
        }
        if (exactSiblings.isEmpty()) {
            return Optional.of(baseDetail);
        }

        Set<Long> siblingSourceIds = exactSiblings.stream()
                .map(ItemEntity::getSourceId)
                .filter(Objects::nonNull)
                .collect(Collectors.toSet());
        Map<Long, SourceEntity> sourcesById = new HashMap<>();
        if (source != null && source.getId() != null) {
            sourcesById.put(source.getId(), source);
        }
        if (!siblingSourceIds.isEmpty()) {
            List<SourceEntity> fetchedSources = sourceMapper.selectList(
                    new LambdaQueryWrapper<SourceEntity>().in(SourceEntity::getId, siblingSourceIds)
            );
            if (fetchedSources != null) {
                for (SourceEntity s : fetchedSources) {
                    if (s != null && s.getId() != null) {
                        sourcesById.put(s.getId(), s);
                    }
                }
            }
        }

        Set<Long> siblingItemIds = exactSiblings.stream()
                .map(ItemEntity::getId)
                .filter(Objects::nonNull)
                .collect(Collectors.toSet());
        Map<Long, ItemAnalysisEntity> analysesByItemId = new HashMap<>();
        if (!siblingItemIds.isEmpty()) {
            List<ItemAnalysisEntity> fetchedAnalyses = analysisMapper.selectList(
                    new LambdaQueryWrapper<ItemAnalysisEntity>().in(ItemAnalysisEntity::getItemId, siblingItemIds)
            );
            if (fetchedAnalyses != null) {
                for (ItemAnalysisEntity a : fetchedAnalyses) {
                    if (a != null && a.getItemId() != null) {
                        analysesByItemId.put(a.getItemId(), a);
                    }
                }
            }
        }

        List<ItemCardDto> siblingCards = new ArrayList<>(exactSiblings.size());
        for (ItemEntity sibling : exactSiblings) {
            SourceEntity sibSource = sibling.getSourceId() != null ? sourcesById.get(sibling.getSourceId()) : null;
            ItemAnalysisEntity sibAnalysis = analysesByItemId.get(sibling.getId());
            siblingCards.add(ApiDtos.toCard(sibling, sibSource, sibAnalysis, null));
        }

        return Optional.of(EventClustering.enrichItemDetail(
                baseDetail,
                siblingCards,
                EventClustering.DEFAULT_PROXIMITY_DAYS
        ));
    }

    public NoteDto upsertNote(Long itemId, UpdateNoteRequest req, Long userId) {
        if (userId == null) {
            throw new UnauthorizedException("Authentication required to update notes or bookmarks.");
        }
        ItemEntity item = itemMapper.selectById(itemId);
        if (item == null) {
            throw new IllegalArgumentException("Item not found: " + itemId);
        }
        UpdateNoteRequest safeReq = req != null ? req : new UpdateNoteRequest(null, null, null);
        UserNoteEntity existing = noteMapper.selectOne(
                new LambdaQueryWrapper<UserNoteEntity>()
                        .eq(UserNoteEntity::getUserId, userId)
                        .eq(UserNoteEntity::getItemId, itemId)
        );
        if (existing == null) {
            UserNoteEntity created = new UserNoteEntity();
            created.setUserId(userId);
            created.setItemId(itemId);
            created.setIsBookmarked(Boolean.TRUE.equals(safeReq.isBookmarked()));
            created.setIsRead(Boolean.TRUE.equals(safeReq.isRead()));
            created.setNoteMarkdown(safeReq.noteMarkdown() != null ? safeReq.noteMarkdown() : "");
            created.setUpdatedAt(OffsetDateTime.now());
            noteMapper.insert(created);
            return NoteDto.from(created);
        } else {
            if (safeReq.isBookmarked() != null) existing.setIsBookmarked(safeReq.isBookmarked());
            if (safeReq.isRead() != null) existing.setIsRead(safeReq.isRead());
            if (safeReq.noteMarkdown() != null) existing.setNoteMarkdown(safeReq.noteMarkdown());
            existing.setUpdatedAt(OffsetDateTime.now());
            noteMapper.updateById(existing);
            return NoteDto.from(existing);
        }
    }

    public StatsSummaryDto getStatsSummary(Long userId) {
        List<SourceEntity> sources = sourceMapper.selectList(
                new LambdaQueryWrapper<SourceEntity>()
                        .orderByAsc(SourceEntity::getPackCode)
                        .orderByAsc(SourceEntity::getId)
        );
        List<ItemEntity> items = itemMapper.selectList(null);
        Map<Long, SourceEntity> sourcesById = sources.stream()
                .collect(Collectors.toMap(SourceEntity::getId, Function.identity(), (a, b) -> a));
        Map<Long, ItemAnalysisEntity> analysesByItemId = analysisMapper.selectList(null).stream()
                .collect(Collectors.toMap(ItemAnalysisEntity::getItemId, Function.identity(), (a, b) -> a));
        Map<Long, UserNoteEntity> notesByItemId = loadNotesByItemId(userId);

        OffsetDateTime todayCutoff = OffsetDateTime.now().minusHours(24);

        long totalItems = 0;
        long unreadItems = 0;
        long bookmarkedItems = 0;
        long todayItems = 0;
        long mustReadUnread = 0;

        Map<String, long[]> packCounters = new LinkedHashMap<>();
        for (String pack : PACK_CATALOG.keySet()) {
            packCounters.put(pack, new long[]{0L, 0L});
        }
        for (SourceEntity source : sources) {
            if (source.getPackCode() != null && !source.getPackCode().isBlank()) {
                packCounters.putIfAbsent(source.getPackCode(), new long[]{0L, 0L});
            }
        }

        Map<Long, long[]> sourceCounters = new LinkedHashMap<>();
        for (SourceEntity source : sources) {
            sourceCounters.put(source.getId(), new long[]{0L, 0L});
        }

        for (ItemEntity item : items) {
            SourceEntity source = item.getSourceId() != null ? sourcesById.get(item.getSourceId()) : null;
            ItemAnalysisEntity analysis = analysesByItemId.get(item.getId());
            UserNoteEntity note = notesByItemId.get(item.getId());

            if (note != null && Boolean.TRUE.equals(note.getIsBookmarked())) {
                bookmarkedItems++;
            }
            if (analysis != null && "skip".equalsIgnoreCase(analysis.getVerdict())) {
                continue;
            }

            totalItems++;
            boolean isRead = note != null && Boolean.TRUE.equals(note.getIsRead());
            boolean isUnread = !isRead;
            if (isUnread) {
                unreadItems++;
                if (analysis != null && "must_read".equalsIgnoreCase(analysis.getVerdict())) {
                    mustReadUnread++;
                }
            }
            OffsetDateTime effectiveTime = item.getPublishedAt() != null ? item.getPublishedAt() : item.getFetchedAt();
            if (effectiveTime != null && !effectiveTime.isBefore(todayCutoff)) {
                todayItems++;
            }

            String itemPack = resolveItemPack(item, source);
            long[] pCounts = packCounters.computeIfAbsent(itemPack, k -> new long[]{0L, 0L});
            pCounts[0]++;
            if (isUnread) {
                pCounts[1]++;
            }

            if (item.getSourceId() != null) {
                long[] sCounts = sourceCounters.computeIfAbsent(item.getSourceId(), k -> new long[]{0L, 0L});
                sCounts[0]++;
                if (isUnread) {
                    sCounts[1]++;
                }
            }
        }

        List<PackStatsDto> byPack = packCounters.entrySet().stream()
                .map(e -> new PackStatsDto(e.getKey(), e.getValue()[0], e.getValue()[1]))
                .toList();

        List<SourceStatsDto> bySource = sources.stream()
                .map(s -> {
                    long[] counts = sourceCounters.getOrDefault(s.getId(), new long[]{0L, 0L});
                    return new SourceStatsDto(s.getId(), s.getName(), s.getPackCode(), counts[0], counts[1]);
                })
                .toList();

        return new StatsSummaryDto(
                totalItems,
                unreadItems,
                bookmarkedItems,
                todayItems,
                mustReadUnread,
                byPack,
                bySource
        );
    }

    public List<TagStatDto> getTagStats(Integer days, Integer limit) {
        int effectiveDays = normalizeTagStatsDays(days);
        int effectiveLimit = normalizeTagStatsLimit(limit);

        List<ItemEntity> items = itemMapper.selectList(null);
        if (items.isEmpty()) {
            return List.of();
        }
        Map<Long, ItemAnalysisEntity> analysesByItemId = analysisMapper.selectList(null).stream()
                .collect(Collectors.toMap(ItemAnalysisEntity::getItemId, Function.identity(), (a, b) -> a));

        OffsetDateTime cutoff = OffsetDateTime.now().minusDays(effectiveDays);
        Map<String, Long> windowCounts = aggregateTagCounts(items, analysesByItemId, cutoff);
        List<TagStatDto> windowSelected = selectTopTags(windowCounts, effectiveLimit);
        long windowTechnicalCount = countTechnicalTags(windowCounts);

        if (windowTechnicalCount >= MIN_WINDOW_TAG_COUNT) {
            return windowSelected;
        }

        Map<String, Long> allTimeCounts = aggregateTagCounts(items, analysesByItemId, null);
        return selectTopTags(allTimeCounts, effectiveLimit);
    }

    private Map<String, Long> aggregateTagCounts(List<ItemEntity> items,
                                                 Map<Long, ItemAnalysisEntity> analysesByItemId,
                                                 OffsetDateTime cutoff) {
        Map<String, Long> counts = new HashMap<>();
        for (ItemEntity item : items) {
            if (cutoff != null) {
                OffsetDateTime effectiveTime = item.getPublishedAt() != null ? item.getPublishedAt() : item.getFetchedAt();
                if (effectiveTime == null || effectiveTime.isBefore(cutoff)) {
                    continue;
                }
            }
            ItemAnalysisEntity analysis = analysesByItemId.get(item.getId());
            if (analysis == null || analysis.getTagsJson() == null || analysis.getTagsJson().isEmpty()) {
                continue;
            }
            if ("skip".equalsIgnoreCase(analysis.getVerdict())) {
                continue;
            }
            Set<String> itemTags = new HashSet<>();
            for (String rawTag : analysis.getTagsJson()) {
                if (rawTag == null) continue;
                String normalized = rawTag.trim().toLowerCase(Locale.ROOT);
                if (!normalized.isEmpty()) {
                    itemTags.add(normalized);
                }
            }
            for (String tag : itemTags) {
                counts.merge(tag, 1L, Long::sum);
            }
        }
        return counts;
    }

    private static long countTechnicalTags(Map<String, Long> counts) {
        return counts.keySet().stream()
                .filter(tag -> !GENERIC_FILLER_TAGS.contains(tag))
                .count();
    }

    public static List<TagStatDto> selectTopTags(Map<String, Long> rawCounts, int limit) {
        if (rawCounts == null || rawCounts.isEmpty()) {
            return List.of();
        }
        Map<String, Long> normalized = new HashMap<>();
        for (Map.Entry<String, Long> entry : rawCounts.entrySet()) {
            if (entry.getKey() == null || entry.getValue() == null || entry.getValue() <= 0) continue;
            String key = entry.getKey().trim().toLowerCase(Locale.ROOT);
            if (!key.isEmpty()) {
                normalized.merge(key, entry.getValue(), Long::sum);
            }
        }
        boolean hasTechnical = normalized.keySet().stream().anyMatch(tag -> !GENERIC_FILLER_TAGS.contains(tag));
        return normalized.entrySet().stream()
                .filter(e -> !hasTechnical || !GENERIC_FILLER_TAGS.contains(e.getKey()))
                .sorted(Comparator.<Map.Entry<String, Long>>comparingLong(Map.Entry::getValue).reversed()
                        .thenComparing(Map.Entry::getKey))
                .limit(Math.max(1, limit))
                .map(e -> new TagStatDto(e.getKey(), e.getValue()))
                .toList();
    }

    public MarkReadResponse markItemsRead(MarkReadRequest request, Long userId) {
        if (userId == null) {
            throw new UnauthorizedException("Authentication required to update read state.");
        }
        boolean targetRead = request == null || request.read() == null || request.read();
        String packFilter = request != null && request.packCode() != null && !request.packCode().isBlank()
                && !"all".equalsIgnoreCase(request.packCode())
                ? request.packCode().trim()
                : null;
        Long sourceFilter = request != null ? request.sourceId() : null;
        Set<Long> itemIdFilter = (request != null && request.itemIds() != null && !request.itemIds().isEmpty())
                ? new HashSet<>(request.itemIds())
                : null;

        List<ItemEntity> items = itemMapper.selectList(null);
        if (items.isEmpty()) {
            return new MarkReadResponse(0);
        }

        Map<Long, SourceEntity> sourcesById = sourceMapper.selectList(null).stream()
                .collect(Collectors.toMap(SourceEntity::getId, Function.identity(), (a, b) -> a));
        Map<Long, UserNoteEntity> notesByItemId = loadNotesByItemId(userId);

        OffsetDateTime now = OffsetDateTime.now();
        int updatedCount = 0;

        for (ItemEntity item : items) {
            if (itemIdFilter != null && !itemIdFilter.contains(item.getId())) {
                continue;
            }
            if (sourceFilter != null && !sourceFilter.equals(item.getSourceId())) {
                continue;
            }
            if (packFilter != null) {
                SourceEntity source = item.getSourceId() != null ? sourcesById.get(item.getSourceId()) : null;
                String itemPack = resolveItemPack(item, source);
                if (!packFilter.equalsIgnoreCase(itemPack)) {
                    continue;
                }
            }

            UserNoteEntity existing = notesByItemId.get(item.getId());
            if (existing == null) {
                if (targetRead) {
                    UserNoteEntity created = new UserNoteEntity();
                    created.setUserId(userId);
                    created.setItemId(item.getId());
                    created.setIsBookmarked(false);
                    created.setIsRead(true);
                    created.setNoteMarkdown("");
                    created.setUpdatedAt(now);
                    noteMapper.insert(created);
                    updatedCount++;
                }
            } else if (!Objects.equals(Boolean.TRUE.equals(existing.getIsRead()), targetRead)) {
                existing.setIsRead(targetRead);
                existing.setUpdatedAt(now);
                noteMapper.updateById(existing);
                updatedCount++;
            }
        }

        return new MarkReadResponse(updatedCount);
    }

    private Map<Long, UserNoteEntity> loadNotesByItemId(Long userId) {
        if (userId == null) {
            return Map.of();
        }
        return noteMapper.selectList(
                new LambdaQueryWrapper<UserNoteEntity>().eq(UserNoteEntity::getUserId, userId)
        ).stream().collect(Collectors.toMap(UserNoteEntity::getItemId, Function.identity(), (a, b) -> a));
    }

    private String resolveItemPack(ItemEntity item, SourceEntity source) {
        if (source != null && source.getPackCode() != null && !source.getPackCode().isBlank()) {
            return source.getPackCode();
        }
        Object metaPack = item.getMetadataJson() != null ? item.getMetadataJson().get("pack_code") : null;
        return metaPack != null && !String.valueOf(metaPack).isBlank() ? String.valueOf(metaPack) : "ai_agent";
    }

    public List<PackSummary> listPacks() {
        List<SourceEntity> sources = sourceMapper.selectList(null);
        List<ItemEntity> items = itemMapper.selectList(null);
        Map<Long, SourceEntity> sourcesById = sources.stream()
                .collect(Collectors.toMap(SourceEntity::getId, Function.identity(), (a, b) -> a));
        Map<Long, ItemAnalysisEntity> analysesByItemId = analysisMapper.selectList(null).stream()
                .collect(Collectors.toMap(ItemAnalysisEntity::getItemId, Function.identity(), (a, b) -> a));

        Map<String, Long> itemCounts = new HashMap<>();
        for (ItemEntity item : items) {
            ItemAnalysisEntity analysis = analysesByItemId.get(item.getId());
            if (analysis != null && "skip".equalsIgnoreCase(analysis.getVerdict())) {
                continue;
            }
            SourceEntity source = item.getSourceId() != null ? sourcesById.get(item.getSourceId()) : null;
            String pack = resolveItemPack(item, source);
            itemCounts.merge(pack, 1L, Long::sum);
        }

        List<PackSummary> summaries = new ArrayList<>();
        for (Map.Entry<String, String[]> entry : PACK_CATALOG.entrySet()) {
            String code = entry.getKey();
            List<SourceEntity> packSources = sources.stream()
                    .filter(s -> code.equalsIgnoreCase(s.getPackCode()))
                    .toList();
            int enabledCount = (int) packSources.stream().filter(s -> Boolean.TRUE.equals(s.getEnabled())).count();
            summaries.add(new PackSummary(
                    code,
                    entry.getValue()[0],
                    entry.getValue()[1],
                    packSources.size(),
                    enabledCount,
                    itemCounts.getOrDefault(code, 0L),
                    enabledCount > 0
            ));
        }
        return summaries;
    }

    public String buildLibraryMarkdownExport(String packCode, String query, Long userId) {
        List<ItemCardDto> saved = listLibraryFeed(packCode, query, "score", 300, userId);
        StringBuilder md = new StringBuilder();
        md.append("# Fathom Library Export\n\n");
        md.append("> Generated: ").append(OffsetDateTime.now()).append(" | Bookmarked signals: ").append(saved.size()).append("\n\n");

        for (ItemCardDto item : saved) {
            md.append("## ").append(item.title()).append("\n\n");
            md.append("- **URL**: ").append(item.canonicalUrl()).append("\n");
            md.append("- **Pack**: `").append(item.packCode()).append("` | **Type**: `").append(item.contentType())
                    .append("` | **Provenance**: `").append(item.provenance()).append("`\n");
            if (item.analysis() != null) {
                md.append("- **Verdict**: `").append(item.analysis().verdict()).append("` (Score: ")
                        .append(item.analysis().score()).append("/100)");
                if (item.analysis().securityReport() != null) {
                    md.append(" | **Security Risk**: `").append(item.analysis().securityReport().getRiskLevel()).append("`");
                }
                md.append("\n");
                md.append("- **One-liner**: ").append(item.analysis().oneLiner()).append("\n");
                if (item.analysis().highlights() != null && !item.analysis().highlights().isEmpty()) {
                    md.append("\n### Verified Highlights\n");
                    for (String h : item.analysis().highlights()) {
                        md.append("- ").append(h).append("\n");
                    }
                }
            }
            if (item.note() != null && item.note().noteMarkdown() != null && !item.note().noteMarkdown().isBlank()) {
                md.append("\n### Personal Notes\n\n");
                md.append(item.note().noteMarkdown()).append("\n");
            }
            md.append("\n---\n\n");
        }
        return md.toString();
    }

    private boolean matchesQuery(ItemEntity item, ItemAnalysisEntity analysis, UserNoteEntity note, String q) {
        if (contains(item.getTitle(), q) || contains(item.getRawSummary(), q)
                || contains(item.getAuthor(), q) || contains(item.getCanonicalUrl(), q)) {
            return true;
        }
        if (analysis != null) {
            if (contains(analysis.getOneLiner(), q)
                    || contains(analysis.getTitleZh(), q)
                    || contains(analysis.getTitleEn(), q)
                    || contains(analysis.getSummaryZh(), q)
                    || contains(analysis.getSummaryEn(), q)
                    || contains(analysis.getFitScenarios(), q)) {
                return true;
            }
            if (analysis.getTagsJson() != null && analysis.getTagsJson().stream().anyMatch(t -> contains(t, q))) {
                return true;
            }
        }
        return note != null && contains(note.getNoteMarkdown(), q);
    }

    private boolean contains(String text, String q) {
        return text != null && text.toLowerCase(Locale.ROOT).contains(q);
    }
}
