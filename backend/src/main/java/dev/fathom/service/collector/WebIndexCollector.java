package dev.fathom.service.collector;

import dev.fathom.entity.SourceEntity;
import dev.fathom.service.github.GitHubUrlCanonicalizer;
import org.jsoup.Jsoup;
import org.jsoup.nodes.Document;
import org.jsoup.nodes.Element;
import org.jsoup.select.Elements;
import org.springframework.stereotype.Component;
import org.springframework.web.client.RestClient;

import java.net.URI;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.time.ZonedDateTime;
import java.time.format.DateTimeFormatter;
import java.util.*;

/**
 * Lightweight HTML index collector for official lab engineering listings that do not expose
 * an RSS/Atom feed (such as https://www.anthropic.com/engineering).
 */
@Component
public class WebIndexCollector implements SignalCollector {

    private static final List<DateTimeFormatter> HUMAN_DATE_FORMATTERS = List.of(
            DateTimeFormatter.ofPattern("MMM d, yyyy", Locale.ENGLISH),
            DateTimeFormatter.ofPattern("MMMM d, yyyy", Locale.ENGLISH),
            DateTimeFormatter.ofPattern("d MMM yyyy", Locale.ENGLISH),
            DateTimeFormatter.ofPattern("d MMMM yyyy", Locale.ENGLISH),
            DateTimeFormatter.ISO_LOCAL_DATE
    );

    private final RestClient restClient;

    public WebIndexCollector(RestClient restClient) {
        this.restClient = restClient;
    }

    @Override
    public boolean supports(String sourceType) {
        return "web_index".equalsIgnoreCase(sourceType)
                || "anthropic_engineering".equalsIgnoreCase(sourceType);
    }

    @Override
    public List<CollectedSignal> collect(SourceEntity source) {
        String endpoint = source.getEndpoint() != null ? source.getEndpoint().trim() : "";
        if (endpoint.isBlank()) {
            throw new IllegalArgumentException("Web index source endpoint must not be blank");
        }

        Map<String, Object> cfg = source.getConfigJson() != null ? source.getConfigJson() : Map.of();
        int maxItems = parseInt(cfg.get("maxItems"), 10);
        String defaultContentType = String.valueOf(cfg.getOrDefault("defaultContentType", "article"));
        String provenance = String.valueOf(cfg.getOrDefault("provenance", "official"));
        String defaultAuthor = firstNonBlank(
                cfg.get("defaultAuthor") != null ? String.valueOf(cfg.get("defaultAuthor")) : "",
                source.getName(),
                "Engineering Blog"
        );
        List<String> includePrefixes = parsePrefixList(cfg.get("linkPrefixes"), cfg.get("linkPrefix"));
        List<String> excludePrefixes = parsePrefixList(cfg.get("excludePrefixes"), cfg.get("excludePrefix"));

        String html;
        try {
            html = restClient.get()
                    .uri(endpoint)
                    .retrieve()
                    .body(String.class);
        } catch (Exception e) {
            throw new IllegalStateException("Failed to fetch web index " + endpoint + ": " + e.getMessage(), e);
        }

        return parseIndexHtml(html, endpoint, defaultAuthor, defaultContentType, provenance,
                maxItems, includePrefixes, excludePrefixes);
    }

    public List<CollectedSignal> parseIndexHtml(String html,
                                                String baseUrl,
                                                String defaultAuthor,
                                                String defaultContentType,
                                                String provenance,
                                                int maxItems,
                                                List<String> includePrefixes,
                                                List<String> excludePrefixes) {
        if (html == null || html.isBlank()) {
            return List.of();
        }

        Document doc = Jsoup.parse(html, baseUrl);
        String canonicalBase = GitHubUrlCanonicalizer.canonicalizeUrl(baseUrl);
        int limit = maxItems > 0 ? maxItems : 10;

        List<CollectedSignal> results = new ArrayList<>();
        Set<String> seenUrls = new HashSet<>();

        // Primary pass: semantic <article> cards (e.g. Anthropic Engineering, modern Next.js/CMS blogs)
        Elements articles = doc.select("article");
        for (Element article : articles) {
            if (results.size() >= limit) {
                break;
            }
            Element anchor = selectPrimaryAnchor(article, canonicalBase, includePrefixes, excludePrefixes);
            if (anchor == null) {
                continue;
            }

            String absUrl = anchor.absUrl("href").trim();
            String canonicalUrl = GitHubUrlCanonicalizer.canonicalizeUrl(absUrl);
            if (canonicalUrl.equals(canonicalBase) || !seenUrls.add(canonicalUrl)) {
                continue;
            }

            String title = extractTitle(article, anchor);
            if (title.length() < 4) {
                continue;
            }

            OffsetDateTime publishedAt = extractPublishedAt(article);
            String summary = extractSummary(article, title, defaultAuthor);

            Map<String, Object> meta = new LinkedHashMap<>();
            meta.put("source_format", "web_index");
            meta.put("index_url", canonicalBase);
            meta.put("source_name", defaultAuthor);

            results.add(new CollectedSignal(
                    canonicalUrl,
                    defaultContentType,
                    provenance,
                    title,
                    defaultAuthor,
                    truncate(summary, 400),
                    truncate(summary, 20_000),
                    meta,
                    publishedAt
            ));
        }

        // Fallback pass: if page has no <article> tags, scan main content links matching includePrefixes
        if (results.isEmpty()) {
            Elements anchors = doc.select("main a[href], body a[href]");
            for (Element anchor : anchors) {
                if (results.size() >= limit) {
                    break;
                }
                if (anchor.closest("nav, footer, header") != null) {
                    continue;
                }
                if (!matchesLinkFilters(anchor, canonicalBase, includePrefixes, excludePrefixes)) {
                    continue;
                }
                String canonicalUrl = GitHubUrlCanonicalizer.canonicalizeUrl(anchor.absUrl("href").trim());
                if (canonicalUrl.equals(canonicalBase) || !seenUrls.add(canonicalUrl)) {
                    continue;
                }
                String title = normalizeWhitespace(anchor.text());
                if (title.length() < 6) {
                    continue;
                }

                String summary = title + " — published on " + defaultAuthor + ".";
                Map<String, Object> meta = new LinkedHashMap<>();
                meta.put("source_format", "web_index");
                meta.put("index_url", canonicalBase);
                meta.put("source_name", defaultAuthor);

                results.add(new CollectedSignal(
                        canonicalUrl,
                        defaultContentType,
                        provenance,
                        title,
                        defaultAuthor,
                        truncate(summary, 400),
                        truncate(summary, 20_000),
                        meta,
                        OffsetDateTime.now(ZoneOffset.UTC)
                ));
            }
        }

        return results;
    }

    private Element selectPrimaryAnchor(Element article,
                                        String canonicalBase,
                                        List<String> includePrefixes,
                                        List<String> excludePrefixes) {
        // Prefer anchors inside headings (h1-h4)
        for (Element headingLink : article.select("h1 a[href], h2 a[href], h3 a[href], h4 a[href]")) {
            if (matchesLinkFilters(headingLink, canonicalBase, includePrefixes, excludePrefixes)) {
                return headingLink;
            }
        }
        // Fallback to any anchor inside the article matching filters
        for (Element link : article.select("a[href]")) {
            if (matchesLinkFilters(link, canonicalBase, includePrefixes, excludePrefixes)) {
                return link;
            }
        }
        return null;
    }

    private boolean matchesLinkFilters(Element anchor,
                                       String canonicalBase,
                                       List<String> includePrefixes,
                                       List<String> excludePrefixes) {
        String absUrl = anchor.absUrl("href").trim();
        if (absUrl.isBlank() || (!absUrl.startsWith("http://") && !absUrl.startsWith("https://"))) {
            return false;
        }
        String canonicalUrl = GitHubUrlCanonicalizer.canonicalizeUrl(absUrl);
        if (canonicalUrl.equals(canonicalBase)) {
            return false;
        }
        String path;
        try {
            path = URI.create(absUrl).getPath();
            if (path == null) path = "";
        } catch (Exception e) {
            return false;
        }

        for (String excluded : excludePrefixes) {
            if (!excluded.isBlank() && path.startsWith(excluded)) {
                return false;
            }
        }
        if (includePrefixes.isEmpty()) {
            return !path.isBlank() && !path.equals("/");
        }
        for (String included : includePrefixes) {
            if (!included.isBlank() && path.startsWith(included) && path.length() > included.length()) {
                return true;
            }
        }
        return false;
    }

    private String extractTitle(Element article, Element anchor) {
        String anchorText = normalizeWhitespace(anchor.text());
        if (anchorText.length() >= 4) {
            return anchorText;
        }
        Element heading = article.selectFirst("h1, h2, h3, h4");
        if (heading != null) {
            return normalizeWhitespace(heading.text());
        }
        return anchorText;
    }

    private OffsetDateTime extractPublishedAt(Element article) {
        Element timeEl = article.selectFirst("time");
        if (timeEl == null) {
            return OffsetDateTime.now(ZoneOffset.UTC);
        }
        String datetimeAttr = timeEl.attr("datetime").trim();
        OffsetDateTime parsed = tryParseDate(datetimeAttr);
        if (parsed != null) {
            return parsed;
        }
        parsed = tryParseDate(normalizeWhitespace(timeEl.text()));
        return parsed != null ? parsed : OffsetDateTime.now(ZoneOffset.UTC);
    }

    private OffsetDateTime tryParseDate(String raw) {
        if (raw == null || raw.isBlank()) {
            return null;
        }
        try {
            return OffsetDateTime.parse(raw);
        } catch (Exception ignored) {
        }
        try {
            return ZonedDateTime.parse(raw, DateTimeFormatter.RFC_1123_DATE_TIME).toOffsetDateTime();
        } catch (Exception ignored) {
        }
        for (DateTimeFormatter fmt : HUMAN_DATE_FORMATTERS) {
            try {
                LocalDate date = LocalDate.parse(raw, fmt);
                return date.atStartOfDay().atOffset(ZoneOffset.UTC);
            } catch (Exception ignored) {
            }
        }
        return null;
    }

    private String extractSummary(Element article, String title, String defaultAuthor) {
        for (Element p : article.select("p")) {
            String text = normalizeWhitespace(p.text());
            if (text.length() >= 25 && !text.equalsIgnoreCase(title)) {
                return text;
            }
        }
        return title + " — official technical post from " + defaultAuthor + ".";
    }

    private List<String> parsePrefixList(Object listVal, Object singleVal) {
        List<String> result = new ArrayList<>();
        if (listVal instanceof Collection<?> col) {
            for (Object item : col) {
                if (item != null && !String.valueOf(item).isBlank()) {
                    result.add(String.valueOf(item).trim());
                }
            }
        } else if (listVal instanceof String s && !s.isBlank()) {
            for (String part : s.split(",")) {
                if (!part.isBlank()) {
                    result.add(part.trim());
                }
            }
        }
        if (singleVal != null && !String.valueOf(singleVal).isBlank()) {
            result.add(String.valueOf(singleVal).trim());
        }
        return result;
    }

    private String normalizeWhitespace(String text) {
        if (text == null) return "";
        return text.replaceAll("\\s+", " ").trim();
    }

    private String firstNonBlank(String... values) {
        for (String v : values) {
            if (v != null && !v.isBlank()) {
                return v.trim();
            }
        }
        return "";
    }

    private String truncate(String s, int max) {
        if (s == null) return "";
        return s.length() <= max ? s : s.substring(0, max - 1) + "…";
    }

    private int parseInt(Object value, int fallback) {
        if (value instanceof Number n) {
            return n.intValue();
        }
        try {
            return value == null ? fallback : Integer.parseInt(String.valueOf(value));
        } catch (Exception e) {
            return fallback;
        }
    }
}
