package dev.fathom.service;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import dev.fathom.config.FathomProperties;
import dev.fathom.dto.ApiDtos;
import dev.fathom.dto.ApiDtos.AnalysisDto;
import dev.fathom.dto.ApiDtos.ItemCardDto;
import dev.fathom.entity.ItemAnalysisEntity;
import dev.fathom.entity.ItemEntity;
import dev.fathom.entity.SourceEntity;
import dev.fathom.mapper.ItemAnalysisMapper;
import dev.fathom.mapper.ItemMapper;
import dev.fathom.mapper.SourceMapper;
import dev.fathom.model.SecurityReport;
import org.springframework.stereotype.Service;

import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.time.format.DateTimeFormatter;
import java.util.*;
import java.util.function.Function;
import java.util.regex.Pattern;
import java.util.stream.Collectors;

/**
 * Generates Fathom's public curated RSS 2.0 XML feed (GET /api/feed.xml).
 */
@Service
public class RssFeedService {

    public static final int DEFAULT_MIN_SCORE = 75;
    public static final int DEFAULT_LIMIT = 30;
    public static final int MAX_LIMIT = 100;
    public static final int MAX_HIGHLIGHTS = 5;

    private static final DateTimeFormatter RFC_2822_UTC = DateTimeFormatter
            .ofPattern("EEE, dd MMM yyyy HH:mm:ss 'GMT'", Locale.US)
            .withZone(ZoneOffset.UTC);

    private static final Pattern INVALID_XML_CHARS = Pattern.compile("[\\u0000-\\u0008\\u000B\\u000C\\u000E-\\u001F\\uFFFE\\uFFFF]");

    private final FathomProperties properties;
    private final SourceMapper sourceMapper;
    private final ItemMapper itemMapper;
    private final ItemAnalysisMapper analysisMapper;

    public RssFeedService(FathomProperties properties,
                          SourceMapper sourceMapper,
                          ItemMapper itemMapper,
                          ItemAnalysisMapper analysisMapper) {
        this.properties = properties;
        this.sourceMapper = sourceMapper;
        this.itemMapper = itemMapper;
        this.analysisMapper = analysisMapper;
    }

    public static int normalizeMinScore(Integer minScore) {
        if (minScore == null) {
            return DEFAULT_MIN_SCORE;
        }
        return Math.max(0, Math.min(minScore, 100));
    }

    public static int parseMinScore(String raw) {
        if (raw == null || raw.isBlank()) {
            return DEFAULT_MIN_SCORE;
        }
        try {
            return normalizeMinScore(Integer.parseInt(raw.trim()));
        } catch (NumberFormatException e) {
            return DEFAULT_MIN_SCORE;
        }
    }

    public static int normalizeLimit(Integer limit) {
        if (limit == null) {
            return DEFAULT_LIMIT;
        }
        return Math.max(1, Math.min(limit, MAX_LIMIT));
    }

    public static int parseLimit(String raw) {
        if (raw == null || raw.isBlank()) {
            return DEFAULT_LIMIT;
        }
        try {
            return normalizeLimit(Integer.parseInt(raw.trim()));
        } catch (NumberFormatException e) {
            return DEFAULT_LIMIT;
        }
    }

    public static String normalizePack(String pack) {
        if (pack == null || pack.isBlank() || "all".equalsIgnoreCase(pack.trim())) {
            return null;
        }
        return pack.trim();
    }

    public static String formatRfc2822Utc(OffsetDateTime timestamp) {
        OffsetDateTime effective = timestamp != null ? timestamp : OffsetDateTime.now(ZoneOffset.UTC);
        return RFC_2822_UTC.format(effective.toInstant());
    }

    public static String escapeXml(String raw) {
        if (raw == null || raw.isEmpty()) {
            return "";
        }
        String cleaned = INVALID_XML_CHARS.matcher(raw).replaceAll("");
        StringBuilder sb = new StringBuilder(cleaned.length() + 16);
        for (int i = 0; i < cleaned.length(); i++) {
            char c = cleaned.charAt(i);
            switch (c) {
                case '&' -> sb.append("&amp;");
                case '<' -> sb.append("&lt;");
                case '>' -> sb.append("&gt;");
                case '"' -> sb.append("&quot;");
                case '\'' -> sb.append("&apos;");
                default -> sb.append(c);
            }
        }
        return sb.toString();
    }

    private static String sanitizeCdata(String raw) {
        if (raw == null || raw.isEmpty()) {
            return "";
        }
        return INVALID_XML_CHARS.matcher(raw).replaceAll("").replace("]]>", "]]]]><![CDATA[>");
    }

    public String generateCuratedRssXml(String pack, Integer minScore, Integer limit, String requestOrigin) {
        String normalizedPack = normalizePack(pack);
        int effectiveMinScore = normalizeMinScore(minScore);
        int effectiveLimit = normalizeLimit(limit);

        List<ItemCardDto> items = selectCuratedItems(normalizedPack, effectiveMinScore, effectiveLimit);
        String baseUrl = resolveBaseUrl(requestOrigin);
        return buildRssXml(items, normalizedPack, effectiveMinScore, effectiveLimit, baseUrl, OffsetDateTime.now(ZoneOffset.UTC));
    }

    public List<ItemCardDto> selectCuratedItems(String pack, int minScore, int limit) {
        String normalizedPack = normalizePack(pack);
        int effectiveMinScore = normalizeMinScore(minScore);
        int effectiveLimit = normalizeLimit(limit);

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

        List<ItemCardDto> matched = new ArrayList<>();
        for (ItemEntity item : items) {
            ItemAnalysisEntity analysis = analysesByItemId.get(item.getId());
            if (analysis == null) {
                continue;
            }
            int score = analysis.getScore() != null ? analysis.getScore() : 0;
            if (score < effectiveMinScore) {
                continue;
            }
            String verdict = analysis.getVerdict() != null ? analysis.getVerdict().trim() : "";
            if ("skip".equalsIgnoreCase(verdict)) {
                continue;
            }

            SourceEntity source = item.getSourceId() != null ? sourcesById.get(item.getSourceId()) : null;
            String itemPack = resolveItemPack(item, source);
            if (normalizedPack != null && !normalizedPack.equalsIgnoreCase(itemPack)) {
                continue;
            }

            matched.add(ApiDtos.toCard(item, source, analysis, null));
        }

        matched.sort(curatedRssComparator());
        if (matched.size() <= effectiveLimit) {
            return matched;
        }
        return new ArrayList<>(matched.subList(0, effectiveLimit));
    }

    public String buildRssXml(List<ItemCardDto> items,
                              String pack,
                              int minScore,
                              int limit,
                              String baseUrl,
                              OffsetDateTime fallbackNow) {
        String normalizedPack = normalizePack(pack);
        String cleanBaseUrl = stripTrailingSlashes(baseUrl != null && !baseUrl.isBlank() ? baseUrl : "http://localhost:3000");

        String channelTitle = resolveChannelTitle(normalizedPack);
        String channelDescription = resolveChannelDescription(normalizedPack);
        String selfUrl = buildSelfUrl(cleanBaseUrl, normalizedPack, minScore, limit);

        OffsetDateTime lastBuild = (items != null && !items.isEmpty())
                ? effectiveTimestamp(items.get(0))
                : fallbackNow;

        StringBuilder xml = new StringBuilder(4096);
        xml.append("<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n");
        xml.append("<rss version=\"2.0\" xmlns:atom=\"http://www.w3.org/2005/Atom\">\n");
        xml.append("  <channel>\n");
        xml.append("    <title>").append(escapeXml(channelTitle)).append("</title>\n");
        xml.append("    <link>").append(escapeXml(cleanBaseUrl)).append("</link>\n");
        xml.append("    <description>").append(escapeXml(channelDescription)).append("</description>\n");
        xml.append("    <lastBuildDate>").append(escapeXml(formatRfc2822Utc(lastBuild))).append("</lastBuildDate>\n");
        xml.append("    <atom:link href=\"").append(escapeXml(selfUrl))
                .append("\" rel=\"self\" type=\"application/rss+xml\"/>\n");

        if (items != null) {
            for (ItemCardDto item : items) {
                appendItemElement(xml, item, cleanBaseUrl);
            }
        }

        xml.append("  </channel>\n");
        xml.append("</rss>\n");
        return xml.toString();
    }

    private void appendItemElement(StringBuilder xml, ItemCardDto item, String cleanBaseUrl) {
        AnalysisDto analysis = item.analysis();
        int score = analysis != null && analysis.score() != null ? analysis.score() : 0;
        String rawTitle = item.title() != null ? item.title() : "";
        String itemTitle = "[" + score + "/100] " + rawTitle;
        String canonicalUrl = item.canonicalUrl() != null ? item.canonicalUrl() : "";
        OffsetDateTime pubTime = effectiveTimestamp(item);

        xml.append("    <item>\n");
        xml.append("      <title>").append(escapeXml(itemTitle)).append("</title>\n");
        xml.append("      <link>").append(escapeXml(canonicalUrl)).append("</link>\n");
        xml.append("      <guid isPermaLink=\"true\">").append(escapeXml(canonicalUrl)).append("</guid>\n");
        xml.append("      <pubDate>").append(escapeXml(formatRfc2822Utc(pubTime))).append("</pubDate>\n");

        Set<String> seenCategories = new LinkedHashSet<>();
        if (item.packCode() != null && !item.packCode().isBlank()) {
            String p = item.packCode().trim();
            seenCategories.add(p.toLowerCase(Locale.ROOT));
            xml.append("      <category>").append(escapeXml(p)).append("</category>\n");
        }
        if (analysis != null && analysis.tags() != null) {
            for (String tag : analysis.tags()) {
                if (tag == null || tag.isBlank()) continue;
                String trimmed = tag.trim();
                if (seenCategories.add(trimmed.toLowerCase(Locale.ROOT))) {
                    xml.append("      <category>").append(escapeXml(trimmed)).append("</category>\n");
                }
            }
        }

        String descriptionHtml = buildItemDescriptionHtml(item, cleanBaseUrl);
        xml.append("      <description><![CDATA[").append(sanitizeCdata(descriptionHtml)).append("]]></description>\n");
        xml.append("    </item>\n");
    }

    private String buildItemDescriptionHtml(ItemCardDto item, String cleanBaseUrl) {
        AnalysisDto analysis = item.analysis();
        int score = analysis != null && analysis.score() != null ? analysis.score() : 0;
        String verdict = analysis != null && analysis.verdict() != null && !analysis.verdict().isBlank()
                ? analysis.verdict().trim()
                : "skim";

        StringBuilder html = new StringBuilder(512);
        if (analysis != null && analysis.oneLiner() != null && !analysis.oneLiner().isBlank()) {
            html.append("<p><strong>").append(escapeXml(analysis.oneLiner().trim())).append("</strong></p>");
        }

        if (analysis != null && analysis.highlights() != null && !analysis.highlights().isEmpty()) {
            List<String> cleanHighlights = analysis.highlights().stream()
                    .filter(Objects::nonNull)
                    .map(String::trim)
                    .filter(s -> !s.isEmpty())
                    .limit(MAX_HIGHLIGHTS)
                    .toList();
            if (!cleanHighlights.isEmpty()) {
                html.append("<ul>");
                for (String h : cleanHighlights) {
                    html.append("<li>").append(escapeXml(h)).append("</li>");
                }
                html.append("</ul>");
            }
        }

        html.append("<p>Verdict: ").append(escapeXml(verdict)).append(" (").append(score).append("/100)");
        SecurityReport security = analysis != null ? analysis.securityReport() : null;
        if (security != null && security.isHasSkillMd()) {
            String risk = security.getRiskLevel() != null && !security.getRiskLevel().isBlank()
                    ? security.getRiskLevel().trim()
                    : "low";
            html.append(" | Security Risk: ").append(escapeXml(risk));
        }
        html.append("</p>");

        String readerUrl = cleanBaseUrl + "/items/" + item.id();
        html.append("<p><a href=\"").append(escapeXml(readerUrl)).append("\">Read on Fathom</a></p>");
        return html.toString();
    }

    private String resolveBaseUrl(String requestOrigin) {
        String configured = properties != null && properties.getAuth() != null
                ? properties.getAuth().getFrontendBaseUrl()
                : null;
        if (configured != null && !configured.isBlank()) {
            return stripTrailingSlashes(configured.trim());
        }
        if (requestOrigin != null && !requestOrigin.isBlank()) {
            return stripTrailingSlashes(requestOrigin.trim());
        }
        return "http://localhost:3000";
    }

    private static String stripTrailingSlashes(String url) {
        String result = url.trim();
        while (result.endsWith("/") && result.length() > 1) {
            result = result.substring(0, result.length() - 1);
        }
        return result;
    }

    private static String resolveChannelTitle(String pack) {
        if (pack == null) {
            return "Fathom — Curated AI & Developer Signals";
        }
        String[] catalogMeta = lookupPackCatalog(pack);
        if (catalogMeta != null) {
            return "Fathom — " + catalogMeta[0];
        }
        return "Fathom — " + pack;
    }

    private static String resolveChannelDescription(String pack) {
        if (pack == null) {
            return "AI-verified high-signal feed covering AI agents, engineering deep dives, and open-source developer tools.";
        }
        String[] catalogMeta = lookupPackCatalog(pack);
        if (catalogMeta != null) {
            return catalogMeta[1] + " Curated and AI-verified by Fathom.";
        }
        return "AI-verified high-signal feed for " + pack + " curated by Fathom.";
    }

    private static String[] lookupPackCatalog(String pack) {
        for (Map.Entry<String, String[]> entry : FathomQueryService.PACK_CATALOG.entrySet()) {
            if (entry.getKey().equalsIgnoreCase(pack)) {
                return entry.getValue();
            }
        }
        return null;
    }

    private static String buildSelfUrl(String cleanBaseUrl, String pack, int minScore, int limit) {
        List<String> params = new ArrayList<>();
        if (pack != null) {
            params.add("pack=" + URLEncoder.encode(pack, StandardCharsets.UTF_8));
        }
        if (minScore != DEFAULT_MIN_SCORE) {
            params.add("minScore=" + minScore);
        }
        if (limit != DEFAULT_LIMIT) {
            params.add("limit=" + limit);
        }
        if (params.isEmpty()) {
            return cleanBaseUrl + "/api/feed.xml";
        }
        return cleanBaseUrl + "/api/feed.xml?" + String.join("&", params);
    }

    private static Comparator<ItemCardDto> curatedRssComparator() {
        Comparator<ItemCardDto> byTimestampDesc = Comparator.comparing(
                RssFeedService::effectiveTimestamp,
                Comparator.nullsLast(Comparator.reverseOrder())
        );
        Comparator<ItemCardDto> byScoreDesc = Comparator.comparingInt(RssFeedService::effectiveScore).reversed();
        Comparator<ItemCardDto> byIdDesc = Comparator.comparing(
                ItemCardDto::id,
                Comparator.nullsLast(Comparator.reverseOrder())
        );
        return byTimestampDesc.thenComparing(byScoreDesc).thenComparing(byIdDesc);
    }

    private static OffsetDateTime effectiveTimestamp(ItemCardDto card) {
        return card.publishedAt() != null ? card.publishedAt() : card.fetchedAt();
    }

    private static int effectiveScore(ItemCardDto card) {
        return card.analysis() != null && card.analysis().score() != null ? card.analysis().score() : 0;
    }

    private static String resolveItemPack(ItemEntity item, SourceEntity source) {
        if (source != null && source.getPackCode() != null && !source.getPackCode().isBlank()) {
            return source.getPackCode().trim();
        }
        Object metaPack = item.getMetadataJson() != null ? item.getMetadataJson().get("pack_code") : null;
        return metaPack != null && !String.valueOf(metaPack).isBlank() ? String.valueOf(metaPack).trim() : "ai_agent";
    }
}
