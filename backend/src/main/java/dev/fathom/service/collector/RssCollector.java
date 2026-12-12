package dev.fathom.service.collector;

import dev.fathom.entity.SourceEntity;
import dev.fathom.service.github.GitHubUrlCanonicalizer;
import org.jsoup.Jsoup;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Component;
import org.springframework.web.client.RestClient;
import org.w3c.dom.Document;
import org.w3c.dom.Element;
import org.w3c.dom.Node;
import org.w3c.dom.NodeList;

import javax.xml.parsers.DocumentBuilderFactory;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.InetAddress;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.OffsetDateTime;
import java.time.ZonedDateTime;
import java.time.format.DateTimeFormatter;
import java.util.*;
import java.util.regex.Pattern;

/**
 * Collects articles from both RSS 2.0 (<rss>/<channel>/<item>) and Atom 1.0 (<feed>/<entry>) feeds.
 */
@Component
public class RssCollector implements SignalCollector {

    static final int SHORT_CONTENT_THRESHOLD = 320;
    static final int MAX_ENRICHMENTS_PER_FEED = 5;
    static final int MAX_ENRICHED_CONTENT_CHARS = 6_000;
    private static final int MAX_ENRICH_HTML_BYTES = 512 * 1024;
    private static final Duration ENRICH_CONNECT_TIMEOUT = Duration.ofSeconds(5);
    private static final Duration ENRICH_REQUEST_TIMEOUT = Duration.ofMillis(5_500);
    private static final String ENRICH_USER_AGENT = "FathomRadar/0.2 (+https://github.com/fathom-radar/fathom)";
    private static final Pattern HTML_TAG_DETECT_PATTERN = Pattern.compile("<[a-zA-Z][a-zA-Z0-9-]*(?:\\s[^>]*)?/?>");
    private static final Pattern MULTI_WHITESPACE_PATTERN = Pattern.compile("\\s+");

    @FunctionalInterface
    public interface ArticleHtmlFetcher {
        Optional<String> fetchHtml(String url);
    }

    private final RestClient restClient;
    private final ArticleHtmlFetcher articleHtmlFetcher;

    @Autowired
    public RssCollector(RestClient restClient) {
        this.restClient = restClient;
        HttpClient enrichHttpClient = HttpClient.newBuilder()
                .connectTimeout(ENRICH_CONNECT_TIMEOUT)
                .followRedirects(HttpClient.Redirect.NORMAL)
                .build();
        this.articleHtmlFetcher = url -> fetchArticleHtml(enrichHttpClient, url);
    }

    RssCollector(RestClient restClient, ArticleHtmlFetcher articleHtmlFetcher) {
        this.restClient = restClient;
        this.articleHtmlFetcher = articleHtmlFetcher != null ? articleHtmlFetcher : url -> Optional.empty();
    }

    @Override
    public boolean supports(String sourceType) {
        return "rss".equalsIgnoreCase(sourceType);
    }

    @Override
    public List<CollectedSignal> collect(SourceEntity source) {
        Map<String, Object> cfg = source.getConfigJson();
        int maxItems = parseInt(cfg.get("maxItems"), 8);
        String defaultContentType = String.valueOf(cfg.getOrDefault("defaultContentType", "article"));
        String provenance = String.valueOf(cfg.getOrDefault("provenance", "engineering_blog"));

        String xml = restClient.get()
                .uri(source.getEndpoint())
                .retrieve()
                .body(String.class);

        List<CollectedSignal> parsed = parseFeedXml(xml, source.getName(), defaultContentType, provenance, maxItems);
        return enrichShortSignals(parsed);
    }

    List<CollectedSignal> enrichShortSignals(List<CollectedSignal> signals) {
        if (signals == null || signals.isEmpty()) {
            return List.of();
        }
        List<CollectedSignal> enriched = new ArrayList<>(signals.size());
        int attempts = 0;
        for (CollectedSignal signal : signals) {
            String existingContent = signal.rawContent() != null ? signal.rawContent() : "";
            if (attempts < MAX_ENRICHMENTS_PER_FEED
                    && existingContent.length() < SHORT_CONTENT_THRESHOLD
                    && isValidHttpUrl(signal.canonicalUrl())) {
                attempts++;
                try {
                    Optional<String> htmlOpt = articleHtmlFetcher.fetchHtml(signal.canonicalUrl());
                    if (htmlOpt.isPresent()) {
                        String extracted = extractArticleTextFromHtml(htmlOpt.get());
                        if (extracted.length() > existingContent.length()) {
                            String preservedSummary = (signal.rawSummary() != null && !signal.rawSummary().isBlank())
                                    ? signal.rawSummary()
                                    : truncate(extracted, 400);
                            Map<String, Object> updatedMeta = new LinkedHashMap<>(signal.metadata());
                            updatedMeta.put("content_enriched", true);
                            enriched.add(new CollectedSignal(
                                    signal.canonicalUrl(),
                                    signal.contentType(),
                                    signal.provenance(),
                                    signal.title(),
                                    signal.author(),
                                    preservedSummary,
                                    extracted,
                                    updatedMeta,
                                    signal.publishedAt()
                            ));
                            continue;
                        }
                    }
                } catch (Exception ignored) {
                    // Best-effort enrichment must never fail feed collection.
                }
            }
            enriched.add(signal);
        }
        return enriched;
    }

    public static String extractArticleTextFromHtml(String html) {
        if (html == null || html.isBlank()) {
            return "";
        }
        if (!HTML_TAG_DETECT_PATTERN.matcher(html).find()) {
            return "";
        }
        try {
            org.jsoup.nodes.Document doc = Jsoup.parse(html);
            String metaDescription = extractMetaDescriptions(doc);
            doc.select("script, style, noscript, nav, header, footer, svg, template").remove();

            String articleText = longestElementText(doc.select("article"));
            String mainText = longestElementText(doc.select("main"));

            String selected;
            if (articleText.length() >= 120) {
                selected = articleText;
            } else if (mainText.length() > articleText.length()) {
                selected = mainText;
            } else if (!articleText.isEmpty()) {
                selected = articleText;
            } else {
                selected = buildFallbackArticleText(doc, metaDescription);
            }

            String normalized = collapseWhitespace(selected);
            if (normalized.isEmpty()) {
                return "";
            }
            return truncateStatic(normalized, MAX_ENRICHED_CONTENT_CHARS);
        } catch (Exception ignored) {
            return "";
        }
    }

    private static String extractMetaDescriptions(org.jsoup.nodes.Document doc) {
        String desc = firstNonBlankStatic(
                doc.select("meta[name=description]").attr("content"),
                doc.select("meta[name=Description]").attr("content")
        );
        String ogDesc = firstNonBlankStatic(
                doc.select("meta[property=og:description]").attr("content"),
                doc.select("meta[name=og:description]").attr("content")
        );
        String cleanDesc = collapseWhitespace(desc);
        String cleanOg = collapseWhitespace(ogDesc);
        if (cleanDesc.isEmpty()) return cleanOg;
        if (cleanOg.isEmpty()) return cleanDesc;
        if (cleanOg.toLowerCase(Locale.ROOT).contains(cleanDesc.toLowerCase(Locale.ROOT))) return cleanOg;
        if (cleanDesc.toLowerCase(Locale.ROOT).contains(cleanOg.toLowerCase(Locale.ROOT))) return cleanDesc;
        return cleanDesc + " " + cleanOg;
    }

    private static String longestElementText(org.jsoup.select.Elements elements) {
        String best = "";
        for (org.jsoup.nodes.Element el : elements) {
            String text = collapseWhitespace(el.text());
            if (text.length() > best.length()) {
                best = text;
            }
        }
        return best;
    }

    private static String buildFallbackArticleText(org.jsoup.nodes.Document doc, String metaDescription) {
        StringBuilder sb = new StringBuilder();
        StringBuilder paragraphs = new StringBuilder();
        for (org.jsoup.nodes.Element p : doc.select("p")) {
            String text = collapseWhitespace(p.text());
            if (!text.isEmpty()) {
                if (!paragraphs.isEmpty()) {
                    paragraphs.append(' ');
                }
                paragraphs.append(text);
            }
        }
        String paragraphText = paragraphs.toString();
        if (!metaDescription.isEmpty()
                && !paragraphText.toLowerCase(Locale.ROOT).contains(metaDescription.toLowerCase(Locale.ROOT))) {
            sb.append(metaDescription);
        }
        if (!paragraphText.isEmpty()) {
            if (!sb.isEmpty()) {
                sb.append(' ');
            }
            sb.append(paragraphText);
        }
        return sb.toString();
    }

    private static Optional<String> fetchArticleHtml(HttpClient httpClient, String rawUrl) {
        try {
            if (!isSafePublicHttpUrl(rawUrl)) {
                return Optional.empty();
            }
            HttpRequest request = HttpRequest.newBuilder(URI.create(rawUrl.trim()))
                    .timeout(ENRICH_REQUEST_TIMEOUT)
                    .header("User-Agent", ENRICH_USER_AGENT)
                    .header("Accept", "text/html, application/xhtml+xml;q=0.9, */*;q=0.5")
                    .GET()
                    .build();

            HttpResponse<InputStream> response = httpClient.send(request, HttpResponse.BodyHandlers.ofInputStream());
            int status = response.statusCode();
            try (InputStream bodyStream = response.body()) {
                if (status < 200 || status >= 300) {
                    return Optional.empty();
                }
                String contentType = response.headers().firstValue("Content-Type").orElse("").toLowerCase(Locale.ROOT);
                String mediaType = contentType.contains(";") ? contentType.substring(0, contentType.indexOf(';')).trim() : contentType.trim();
                if (!mediaType.isEmpty() && !mediaType.equals("text/html") && !mediaType.equals("application/xhtml+xml")) {
                    return Optional.empty();
                }
                if (bodyStream == null) {
                    return Optional.empty();
                }
                ByteArrayOutputStream out = new ByteArrayOutputStream();
                byte[] buffer = new byte[8192];
                int total = 0;
                int read;
                while (total < MAX_ENRICH_HTML_BYTES && (read = bodyStream.read(buffer, 0, Math.min(buffer.length, MAX_ENRICH_HTML_BYTES - total))) != -1) {
                    out.write(buffer, 0, read);
                    total += read;
                }
                return Optional.of(out.toString(StandardCharsets.UTF_8));
            }
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            return Optional.empty();
        } catch (Exception ignored) {
            return Optional.empty();
        }
    }

    private static boolean isValidHttpUrl(String rawUrl) {
        if (rawUrl == null || rawUrl.isBlank()) {
            return false;
        }
        try {
            URI uri = URI.create(rawUrl.trim());
            String scheme = uri.getScheme();
            String host = uri.getHost();
            return scheme != null
                    && ("http".equalsIgnoreCase(scheme) || "https".equalsIgnoreCase(scheme))
                    && host != null && !host.isBlank();
        } catch (Exception e) {
            return false;
        }
    }

    private static boolean isSafePublicHttpUrl(String rawUrl) {
        if (!isValidHttpUrl(rawUrl)) {
            return false;
        }
        try {
            URI uri = URI.create(rawUrl.trim());
            String host = uri.getHost().toLowerCase(Locale.ROOT);
            if ("localhost".equals(host) || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal")) {
                return false;
            }
            for (InetAddress addr : InetAddress.getAllByName(host)) {
                if (addr.isAnyLocalAddress()
                        || addr.isLoopbackAddress()
                        || addr.isLinkLocalAddress()
                        || addr.isSiteLocalAddress()
                        || addr.isMulticastAddress()) {
                    return false;
                }
            }
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    private static String collapseWhitespace(String text) {
        if (text == null || text.isBlank()) {
            return "";
        }
        return MULTI_WHITESPACE_PATTERN.matcher(text).replaceAll(" ").trim();
    }

    private static String firstNonBlankStatic(String... values) {
        for (String v : values) {
            if (v != null && !v.isBlank()) return v.trim();
        }
        return "";
    }

    private static String truncateStatic(String s, int max) {
        if (s == null) return "";
        return s.length() <= max ? s : s.substring(0, max - 1) + "…";
    }

    public record ParsedFeed(String title, String feedType, List<CollectedSignal> items) {}

    public Optional<ParsedFeed> parseFeedMetadataAndItems(String xml,
                                                          String defaultAuthor,
                                                          String defaultContentType,
                                                          String provenance,
                                                          int maxItems) {
        if (xml == null || xml.isBlank()) {
            return Optional.empty();
        }
        try {
            DocumentBuilderFactory factory = createSafeDocumentBuilderFactory();
            String trimmed = stripBom(xml).trim();
            if (!trimmed.startsWith("<")) {
                return Optional.empty();
            }
            Document doc = factory.newDocumentBuilder()
                    .parse(new ByteArrayInputStream(trimmed.getBytes(StandardCharsets.UTF_8)));
            Element root = doc.getDocumentElement();
            if (root == null) {
                return Optional.empty();
            }

            String rootName = localName(root);
            if ("feed".equalsIgnoreCase(rootName)) {
                String feedTitle = childText(root, "title");
                String effectiveAuthor = !feedTitle.isBlank() ? feedTitle : defaultAuthor;
                List<CollectedSignal> items = parseAtom(root, effectiveAuthor, defaultContentType, provenance, maxItems);
                return Optional.of(new ParsedFeed(feedTitle, "atom", items));
            }
            if ("rss".equalsIgnoreCase(rootName) || "rdf".equalsIgnoreCase(rootName)) {
                String feedTitle = rssChannelTitle(root);
                String effectiveAuthor = !feedTitle.isBlank() ? feedTitle : defaultAuthor;
                List<CollectedSignal> items = parseRss(root, effectiveAuthor, defaultContentType, provenance, maxItems);
                return Optional.of(new ParsedFeed(feedTitle, "rss", items));
            }
            return Optional.empty();
        } catch (Exception e) {
            return Optional.empty();
        }
    }

    public List<CollectedSignal> parseFeedXml(String xml,
                                              String defaultAuthor,
                                              String defaultContentType,
                                              String provenance,
                                              int maxItems) {
        if (xml == null || xml.isBlank()) {
            return List.of();
        }
        try {
            DocumentBuilderFactory factory = createSafeDocumentBuilderFactory();

            Document doc = factory.newDocumentBuilder()
                    .parse(new ByteArrayInputStream(stripBom(xml).trim().getBytes(StandardCharsets.UTF_8)));
            Element root = doc.getDocumentElement();
            if (root == null) {
                return List.of();
            }

            String rootName = localName(root);
            if ("feed".equalsIgnoreCase(rootName)) {
                return parseAtom(root, defaultAuthor, defaultContentType, provenance, maxItems);
            }
            return parseRss(root, defaultAuthor, defaultContentType, provenance, maxItems);
        } catch (Exception e) {
            throw new IllegalStateException("Failed to parse RSS/Atom XML feed", e);
        }
    }

    private DocumentBuilderFactory createSafeDocumentBuilderFactory() throws Exception {
        DocumentBuilderFactory factory = DocumentBuilderFactory.newInstance();
        factory.setNamespaceAware(true);
        factory.setXIncludeAware(false);
        factory.setExpandEntityReferences(false);
        factory.setFeature("http://apache.org/xml/features/disallow-doctype-decl", true);
        factory.setFeature("http://xml.org/sax/features/external-general-entities", false);
        factory.setFeature("http://xml.org/sax/features/external-parameter-entities", false);
        factory.setFeature("http://apache.org/xml/features/nonvalidating/load-external-dtd", false);
        return factory;
    }

    private String rssChannelTitle(Element root) {
        NodeList children = root.getChildNodes();
        for (int i = 0; i < children.getLength(); i++) {
            Node n = children.item(i);
            if (n instanceof Element el && "channel".equalsIgnoreCase(localName(el))) {
                String title = childText(el, "title");
                if (!title.isBlank()) {
                    return title;
                }
            }
        }
        return childText(root, "title");
    }

    private String stripBom(String text) {
        return text.startsWith("\uFEFF") ? text.substring(1) : text;
    }

    private List<CollectedSignal> parseRss(Element root,
                                           String defaultAuthor,
                                           String defaultContentType,
                                           String provenance,
                                           int maxItems) {
        List<CollectedSignal> results = new ArrayList<>();
        NodeList items = root.getElementsByTagName("item");
        for (int i = 0; i < items.getLength() && results.size() < maxItems; i++) {
            Node node = items.item(i);
            if (!(node instanceof Element el)) continue;

            String title = childText(el, "title");
            String link = childText(el, "link");
            if (title.isBlank() || link.isBlank()) continue;

            String author = firstNonBlank(childText(el, "creator"), childText(el, "author"), defaultAuthor);
            String description = childText(el, "description");
            String contentEncoded = childText(el, "encoded");
            String rawHtml = contentEncoded.isBlank() ? description : contentEncoded;
            String plainSummary = htmlToText(description.isBlank() ? rawHtml : description);
            String plainContent = htmlToText(rawHtml);

            OffsetDateTime publishedAt = parseDate(firstNonBlank(childText(el, "pubDate"), childText(el, "date")));

            Map<String, Object> meta = new LinkedHashMap<>();
            meta.put("feed_format", "rss");
            meta.put("source_name", defaultAuthor);

            results.add(new CollectedSignal(
                    GitHubUrlCanonicalizer.canonicalizeUrl(link),
                    defaultContentType,
                    provenance,
                    title,
                    author,
                    truncate(plainSummary, 400),
                    truncate(plainContent, 20_000),
                    meta,
                    publishedAt
            ));
        }
        return results;
    }

    private List<CollectedSignal> parseAtom(Element root,
                                            String defaultAuthor,
                                            String defaultContentType,
                                            String provenance,
                                            int maxItems) {
        List<CollectedSignal> results = new ArrayList<>();
        NodeList entries = root.getElementsByTagNameNS("*", "entry");
        if (entries.getLength() == 0) {
            entries = root.getElementsByTagName("entry");
        }
        for (int i = 0; i < entries.getLength() && results.size() < maxItems; i++) {
            Node node = entries.item(i);
            if (!(node instanceof Element el)) continue;

            String title = childText(el, "title");
            String link = atomLink(el);
            if (title.isBlank() || link.isBlank()) continue;

            String author = firstNonBlank(atomAuthor(el), defaultAuthor);
            String summary = childText(el, "summary");
            String content = childText(el, "content");
            String rawBody = content.isBlank() ? summary : content;
            String plainSummary = htmlToText(summary.isBlank() ? rawBody : summary);
            String plainContent = htmlToText(rawBody);

            OffsetDateTime publishedAt = parseDate(firstNonBlank(childText(el, "published"), childText(el, "updated")));

            Map<String, Object> meta = new LinkedHashMap<>();
            meta.put("feed_format", "atom");
            meta.put("source_name", defaultAuthor);

            results.add(new CollectedSignal(
                    GitHubUrlCanonicalizer.canonicalizeUrl(link),
                    defaultContentType,
                    provenance,
                    title,
                    author,
                    truncate(plainSummary, 400),
                    truncate(plainContent, 20_000),
                    meta,
                    publishedAt
            ));
        }
        return results;
    }

    private String atomLink(Element entry) {
        NodeList children = entry.getChildNodes();
        String fallback = "";
        for (int i = 0; i < children.getLength(); i++) {
            Node n = children.item(i);
            if (n instanceof Element el && "link".equalsIgnoreCase(localName(el))) {
                String href = el.getAttribute("href").trim();
                String rel = el.getAttribute("rel").trim();
                if (!href.isBlank()) {
                    if (rel.isBlank() || "alternate".equalsIgnoreCase(rel)) {
                        return href;
                    }
                    if (fallback.isBlank()) {
                        fallback = href;
                    }
                }
            }
        }
        return fallback;
    }

    private String atomAuthor(Element entry) {
        NodeList children = entry.getChildNodes();
        for (int i = 0; i < children.getLength(); i++) {
            Node n = children.item(i);
            if (n instanceof Element el && "author".equalsIgnoreCase(localName(el))) {
                String name = childText(el, "name");
                if (!name.isBlank()) return name;
            }
        }
        return "";
    }

    private String childText(Element parent, String targetLocalName) {
        NodeList children = parent.getChildNodes();
        for (int i = 0; i < children.getLength(); i++) {
            Node n = children.item(i);
            if (n instanceof Element el && targetLocalName.equalsIgnoreCase(localName(el))) {
                String text = el.getTextContent();
                if (text != null && !text.isBlank()) {
                    return text.trim();
                }
            }
        }
        return "";
    }

    private String localName(Element el) {
        return el.getLocalName() != null ? el.getLocalName() : el.getTagName();
    }

    private String htmlToText(String html) {
        if (html == null || html.isBlank()) return "";
        return Jsoup.parse(html).text().trim();
    }

    private OffsetDateTime parseDate(String raw) {
        if (raw == null || raw.isBlank()) return OffsetDateTime.now();
        try {
            return OffsetDateTime.parse(raw);
        } catch (Exception ignored) {
        }
        try {
            return ZonedDateTime.parse(raw, DateTimeFormatter.RFC_1123_DATE_TIME).toOffsetDateTime();
        } catch (Exception ignored) {
        }
        return OffsetDateTime.now();
    }

    private String firstNonBlank(String... values) {
        for (String v : values) {
            if (v != null && !v.isBlank()) return v.trim();
        }
        return "";
    }

    private String truncate(String s, int max) {
        if (s == null) return "";
        return s.length() <= max ? s : s.substring(0, max - 1) + "…";
    }

    private int parseInt(Object value, int fallback) {
        if (value instanceof Number n) return n.intValue();
        try {
            return value == null ? fallback : Integer.parseInt(String.valueOf(value));
        } catch (Exception e) {
            return fallback;
        }
    }
}
