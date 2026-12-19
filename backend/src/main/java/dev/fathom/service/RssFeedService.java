package dev.fathom.service;

import com.baomidou.mybatisplus.core.conditions.query.QueryWrapper;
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
    public static final int MAX_HIGHLIGHTS = 3;
    public static final int MAX_QUERY_LENGTH = 80;
    public static final String DEFAULT_LANG = "zh";
    public static final String DEFAULT_PUBLIC_BASE_URL = "https://radar.manbangbang.com";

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

    public static String normalizeLang(String lang) {
        if (lang == null || lang.isBlank()) {
            return DEFAULT_LANG;
        }
        String lower = lang.trim().toLowerCase(Locale.ROOT);
        if ("en".equals(lower) || lower.startsWith("en-") || lower.startsWith("en_")) {
            return "en";
        }
        return DEFAULT_LANG;
    }

    public static String normalizeQuery(String query) {
        if (query == null || query.isBlank()) {
            return null;
        }
        String trimmed = query.trim();
        if (trimmed.length() > MAX_QUERY_LENGTH) {
            trimmed = trimmed.substring(0, MAX_QUERY_LENGTH).trim();
        }
        return trimmed.isEmpty() ? null : trimmed;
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
        return generateCuratedRssXml(pack, minScore, limit, DEFAULT_LANG, null, requestOrigin);
    }

    public String generateCuratedRssXml(String pack,
                                        Integer minScore,
                                        Integer limit,
                                        String lang,
                                        String query,
                                        String requestOrigin) {
        String normalizedPack = normalizePack(pack);
        int effectiveMinScore = normalizeMinScore(minScore);
        int effectiveLimit = normalizeLimit(limit);
        String normalizedLang = normalizeLang(lang);
        String normalizedQuery = normalizeQuery(query);

        List<ItemCardDto> items = selectCuratedItems(normalizedPack, effectiveMinScore, effectiveLimit, normalizedQuery);
        String baseUrl = resolveBaseUrl(requestOrigin);
        return buildRssXml(
                items,
                normalizedPack,
                effectiveMinScore,
                effectiveLimit,
                normalizedLang,
                normalizedQuery,
                baseUrl,
                OffsetDateTime.now(ZoneOffset.UTC)
        );
    }

    public List<ItemCardDto> selectCuratedItems(String pack, int minScore, int limit) {
        return selectCuratedItems(pack, minScore, limit, null);
    }

    public List<ItemCardDto> selectCuratedItems(String pack, int minScore, int limit, String query) {
        String normalizedPack = normalizePack(pack);
        int effectiveMinScore = normalizeMinScore(minScore);
        int effectiveLimit = normalizeLimit(limit);
        String normalizedQuery = normalizeQuery(query);
        String lowerQuery = normalizedQuery != null ? normalizedQuery.toLowerCase(Locale.ROOT) : null;

        List<ItemEntity> items = itemMapper.selectList(
                new QueryWrapper<ItemEntity>()
                        .select(
                                "id",
                                "source_id",
                                "canonical_url",
                                "content_type",
                                "provenance",
                                "title",
                                "author",
                                "raw_summary",
                                "status",
                                "published_at",
                                "fetched_at",
                                "(COALESCE(metadata_json, '{}'::jsonb) - 'skill_md_content') AS metadata_json"
                        )
                        .orderByDesc("published_at", "fetched_at")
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

            if (lowerQuery != null && !matchesKeyword(item, analysis, source, lowerQuery)) {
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

    private static boolean matchesKeyword(ItemEntity item,
                                          ItemAnalysisEntity analysis,
                                          SourceEntity source,
                                          String lowerQuery) {
        if (containsIgnoreCase(item.getTitle(), lowerQuery)
                || containsIgnoreCase(analysis.getTitleZh(), lowerQuery)
                || containsIgnoreCase(analysis.getTitleEn(), lowerQuery)
                || containsIgnoreCase(analysis.getSummaryZh(), lowerQuery)
                || containsIgnoreCase(analysis.getSummaryEn(), lowerQuery)
                || containsIgnoreCase(analysis.getOneLiner(), lowerQuery)
                || containsIgnoreCase(source != null ? source.getName() : null, lowerQuery)) {
            return true;
        }
        if (analysis.getTagsJson() != null) {
            for (String tag : analysis.getTagsJson()) {
                if (containsIgnoreCase(tag, lowerQuery)) {
                    return true;
                }
            }
        }
        return false;
    }

    private static boolean containsIgnoreCase(String text, String lowerQuery) {
        if (text == null || text.isEmpty()) {
            return false;
        }
        return text.toLowerCase(Locale.ROOT).contains(lowerQuery);
    }

    public String buildRssXml(List<ItemCardDto> items,
                              String pack,
                              int minScore,
                              int limit,
                              String baseUrl,
                              OffsetDateTime fallbackNow) {
        return buildRssXml(items, pack, minScore, limit, DEFAULT_LANG, null, baseUrl, fallbackNow);
    }

    public String buildRssXml(List<ItemCardDto> items,
                              String pack,
                              int minScore,
                              int limit,
                              String lang,
                              String query,
                              String baseUrl,
                              OffsetDateTime fallbackNow) {
        String normalizedPack = normalizePack(pack);
        int effectiveMinScore = normalizeMinScore(minScore);
        int effectiveLimit = normalizeLimit(limit);
        String normalizedLang = normalizeLang(lang);
        String normalizedQuery = normalizeQuery(query);
        String cleanBaseUrl = stripTrailingSlashes(
                baseUrl != null && !baseUrl.isBlank() ? baseUrl : DEFAULT_PUBLIC_BASE_URL
        );

        String channelTitle = resolveChannelTitle(normalizedLang, normalizedPack, normalizedQuery);
        String channelDescription = resolveChannelDescription(normalizedLang);
        String channelLanguage = "en".equals(normalizedLang) ? "en" : "zh-CN";
        String channelLink = cleanBaseUrl + "/";
        String selfUrl = buildSelfUrl(cleanBaseUrl, normalizedPack, effectiveMinScore, effectiveLimit, normalizedLang, normalizedQuery);

        OffsetDateTime lastBuild = (items != null && !items.isEmpty())
                ? effectiveTimestamp(items.get(0))
                : fallbackNow;

        StringBuilder xml = new StringBuilder(4096);
        xml.append("<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n");
        xml.append("<rss version=\"2.0\" xmlns:atom=\"http://www.w3.org/2005/Atom\">\n");
        xml.append("  <channel>\n");
        xml.append("    <title>").append(escapeXml(channelTitle)).append("</title>\n");
        xml.append("    <link>").append(escapeXml(channelLink)).append("</link>\n");
        xml.append("    <description>").append(escapeXml(channelDescription)).append("</description>\n");
        xml.append("    <language>").append(channelLanguage).append("</language>\n");
        xml.append("    <lastBuildDate>").append(escapeXml(formatRfc2822Utc(lastBuild))).append("</lastBuildDate>\n");
        xml.append("    <atom:link href=\"").append(escapeXml(selfUrl))
                .append("\" rel=\"self\" type=\"application/rss+xml\"/>\n");

        if (items != null) {
            for (ItemCardDto item : items) {
                appendItemElement(xml, item, normalizedLang, cleanBaseUrl);
            }
        }

        xml.append("  </channel>\n");
        xml.append("</rss>\n");
        return xml.toString();
    }

    private void appendItemElement(StringBuilder xml, ItemCardDto item, String lang, String cleanBaseUrl) {
        AnalysisDto analysis = item.analysis();
        Integer score = analysis != null ? analysis.score() : null;
        boolean isEn = "en".equals(lang);

        String localizedTitle = isEn
                ? firstNonBlank(item.titleEn(), analysis != null ? analysis.titleEn() : null, item.title(), "")
                : firstNonBlank(item.titleZh(), analysis != null ? analysis.titleZh() : null, item.title(), "");

        String itemTitle;
        if (score != null) {
            itemTitle = isEn
                    ? "[" + score + "/100] " + localizedTitle
                    : "[" + score + "分] " + localizedTitle;
        } else {
            itemTitle = localizedTitle;
        }

        String canonicalUrl = item.canonicalUrl() != null ? item.canonicalUrl().trim() : "";
        String readerUrl = cleanBaseUrl + "/items/" + item.id();
        // Preserve existing canonicalUrl as <guid> to avoid duplicate pushes for existing RSS subscribers
        String guidValue = isSafeHttpUrl(canonicalUrl) ? canonicalUrl : readerUrl;
        OffsetDateTime pubTime = effectiveTimestamp(item);

        xml.append("    <item>\n");
        xml.append("      <title>").append(escapeXml(itemTitle)).append("</title>\n");
        xml.append("      <link>").append(escapeXml(readerUrl)).append("</link>\n");
        xml.append("      <guid isPermaLink=\"true\">").append(escapeXml(guidValue)).append("</guid>\n");
        xml.append("      <comments>").append(escapeXml(readerUrl)).append("</comments>\n");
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

        String descriptionHtml = buildItemDescriptionHtml(item, lang, cleanBaseUrl);
        xml.append("      <description><![CDATA[").append(sanitizeCdata(descriptionHtml)).append("]]></description>\n");
        xml.append("    </item>\n");
    }

    private String buildItemDescriptionHtml(ItemCardDto item, String lang, String cleanBaseUrl) {
        AnalysisDto analysis = item.analysis();
        Integer score = analysis != null ? analysis.score() : null;
        boolean isEn = "en".equals(lang);

        StringBuilder html = new StringBuilder(512);
        String summary = isEn
                ? firstNonBlank(item.summaryEn(), analysis != null ? analysis.summaryEn() : null, analysis != null ? analysis.oneLiner() : null)
                : firstNonBlank(item.summaryZh(), analysis != null ? analysis.summaryZh() : null, analysis != null ? analysis.oneLiner() : null);

        if (summary != null) {
            html.append("<p>").append(escapeXml(summary)).append("</p>");
        }

        List<String> localizedHighlights = resolveLocalizedHighlights(item, analysis, isEn);
        if (!localizedHighlights.isEmpty()) {
            html.append("<ul>");
            for (String h : localizedHighlights) {
                html.append("<li>").append(escapeXml(h)).append("</li>");
            }
            html.append("</ul>");
        }

        String sourceName = firstNonBlank(item.sourceName(), "Fathom");
        String readerUrl = cleanBaseUrl + "/items/" + item.id();
        String safeOriginalUrl = isSafeHttpUrl(item.canonicalUrl()) ? item.canonicalUrl().trim() : null;
        if (isEn) {
            html.append("<p>Source: ").append(escapeXml(sourceName));
            if (score != null) {
                html.append(" · Score ").append(score).append("/100");
            }
            html.append(" · <a href=\"").append(escapeXml(readerUrl))
                    .append("\">Read full bilingual breakdown on Fathom</a>");
            if (safeOriginalUrl != null) {
                html.append(" · <a href=\"").append(escapeXml(safeOriginalUrl))
                        .append("\">Original source</a>");
            }
            html.append("</p>");
        } else {
            html.append("<p>来源：").append(escapeXml(sourceName));
            if (score != null) {
                html.append(" · AI 评分 ").append(score).append("/100");
            }
            html.append(" · <a href=\"").append(escapeXml(readerUrl))
                    .append("\">在 Fathom 查看双语拆解与相关动态</a>");
            if (safeOriginalUrl != null) {
                html.append(" · <a href=\"").append(escapeXml(safeOriginalUrl))
                        .append("\">查看原文</a>");
            }
            html.append("</p>");
        }
        return html.toString();
    }

    private static boolean isSafeHttpUrl(String raw) {
        if (raw == null) {
            return false;
        }
        String trimmed = raw.trim();
        if (trimmed.isEmpty()) {
            return false;
        }
        String lower = trimmed.toLowerCase(Locale.ROOT);
        return lower.startsWith("http://") || lower.startsWith("https://");
    }

    private static List<String> resolveLocalizedHighlights(ItemCardDto item, AnalysisDto analysis, boolean isEn) {
        List<String> preferred = isEn
                ? firstNonEmptyList(item.highlightsEn(), analysis != null ? analysis.highlightsEn() : null)
                : firstNonEmptyList(item.highlightsZh(), analysis != null ? analysis.highlightsZh() : null);
        List<String> candidates = !preferred.isEmpty()
                ? preferred
                : (analysis != null && analysis.highlights() != null ? analysis.highlights() : List.of());

        return candidates.stream()
                .filter(Objects::nonNull)
                .map(String::trim)
                .filter(s -> !s.isEmpty())
                .limit(MAX_HIGHLIGHTS)
                .toList();
    }

    private static List<String> firstNonEmptyList(List<String> first, List<String> second) {
        if (first != null && !first.isEmpty()) {
            return first;
        }
        if (second != null && !second.isEmpty()) {
            return second;
        }
        return List.of();
    }

    private static String firstNonBlank(String... candidates) {
        for (String c : candidates) {
            if (c != null && !c.isBlank()) {
                return c.trim();
            }
        }
        return null;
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
        return DEFAULT_PUBLIC_BASE_URL;
    }

    private static String stripTrailingSlashes(String url) {
        String result = url.trim();
        while (result.endsWith("/") && result.length() > 1) {
            result = result.substring(0, result.length() - 1);
        }
        return result;
    }

    private static String resolveChannelTitle(String lang, String pack, String query) {
        String packLabel = null;
        if (pack != null) {
            String[] catalogMeta = lookupPackCatalog(pack);
            packLabel = catalogMeta != null ? catalogMeta[0] : pack;
        }

        if ("en".equals(lang)) {
            String base = packLabel != null
                    ? "Fathom — " + packLabel
                    : "Fathom — Curated AI & Developer Signals";
            return query != null ? base + " · Query: " + query : base;
        }

        StringBuilder title = new StringBuilder("Fathom 精选 AI 工程信号");
        if (packLabel != null) {
            title.append(" · ").append(packLabel);
        }
        if (query != null) {
            title.append(" · 关键词: ").append(query);
        }
        return title.toString();
    }

    private static String resolveChannelDescription(String lang) {
        if ("en".equals(lang)) {
            return "Curated high-signal AI engineering, agent, and developer feed verified by Fathom.";
        }
        return "Fathom AI 工程与开发者信号雷达精选流：AI 验货打分、大白话中文拆解与双语摘要。";
    }

    private static String[] lookupPackCatalog(String pack) {
        for (Map.Entry<String, String[]> entry : FathomQueryService.PACK_CATALOG.entrySet()) {
            if (entry.getKey().equalsIgnoreCase(pack)) {
                return entry.getValue();
            }
        }
        return null;
    }

    private static String buildSelfUrl(String cleanBaseUrl,
                                       String pack,
                                       int minScore,
                                       int limit,
                                       String lang,
                                       String query) {
        List<String> params = new ArrayList<>();
        if (pack != null) {
            params.add("pack=" + encodeQueryValue(pack));
        }
        if (minScore != DEFAULT_MIN_SCORE) {
            params.add("minScore=" + minScore);
        }
        if (limit != DEFAULT_LIMIT) {
            params.add("limit=" + limit);
        }
        if (!DEFAULT_LANG.equals(lang)) {
            params.add("lang=" + encodeQueryValue(lang));
        }
        if (query != null) {
            params.add("q=" + encodeQueryValue(query));
        }
        if (params.isEmpty()) {
            return cleanBaseUrl + "/api/feed.xml";
        }
        return cleanBaseUrl + "/api/feed.xml?" + String.join("&", params);
    }

    private static String encodeQueryValue(String value) {
        return URLEncoder.encode(value, StandardCharsets.UTF_8).replace("+", "%20");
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
