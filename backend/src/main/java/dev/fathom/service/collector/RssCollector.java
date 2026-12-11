package dev.fathom.service.collector;

import dev.fathom.entity.SourceEntity;
import dev.fathom.service.github.GitHubUrlCanonicalizer;
import org.jsoup.Jsoup;
import org.springframework.stereotype.Component;
import org.springframework.web.client.RestClient;
import org.w3c.dom.Document;
import org.w3c.dom.Element;
import org.w3c.dom.Node;
import org.w3c.dom.NodeList;

import javax.xml.parsers.DocumentBuilderFactory;
import java.io.ByteArrayInputStream;
import java.nio.charset.StandardCharsets;
import java.time.OffsetDateTime;
import java.time.ZonedDateTime;
import java.time.format.DateTimeFormatter;
import java.util.*;

/**
 * Collects articles from both RSS 2.0 (<rss>/<channel>/<item>) and Atom 1.0 (<feed>/<entry>) feeds.
 */
@Component
public class RssCollector implements SignalCollector {

    private final RestClient restClient;

    public RssCollector(RestClient restClient) {
        this.restClient = restClient;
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

        return parseFeedXml(xml, source.getName(), defaultContentType, provenance, maxItems);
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
