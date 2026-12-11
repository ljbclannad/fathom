package dev.fathom.service;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import dev.fathom.dto.ApiDtos.OpmlImportResponse;
import dev.fathom.entity.SourceEntity;
import dev.fathom.mapper.SourceMapper;
import org.springframework.stereotype.Service;
import org.w3c.dom.*;

import javax.xml.XMLConstants;
import javax.xml.parsers.DocumentBuilderFactory;
import javax.xml.transform.OutputKeys;
import javax.xml.transform.Transformer;
import javax.xml.transform.TransformerFactory;
import javax.xml.transform.dom.DOMSource;
import javax.xml.transform.stream.StreamResult;
import java.io.ByteArrayInputStream;
import java.io.StringWriter;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.time.format.DateTimeFormatter;
import java.util.*;

/**
 * OPML 2.0 export & safe XXE-hardened import for RSS sources grouped by pack_code.
 */
@Service
public class OpmlService {

    public record ParsedOpmlFeed(String name, String xmlUrl, String packCode) {}

    private final SourceMapper sourceMapper;

    public OpmlService(SourceMapper sourceMapper) {
        this.sourceMapper = sourceMapper;
    }

    public String exportOpml(boolean enabledOnly) {
        LambdaQueryWrapper<SourceEntity> wrapper = new LambdaQueryWrapper<SourceEntity>()
                .eq(SourceEntity::getSourceType, "rss")
                .orderByAsc(SourceEntity::getPackCode)
                .orderByAsc(SourceEntity::getName)
                .orderByAsc(SourceEntity::getId);
        if (enabledOnly) {
            wrapper.eq(SourceEntity::getEnabled, true);
        }
        List<SourceEntity> rssSources = sourceMapper.selectList(wrapper);
        return buildOpmlXml(rssSources);
    }

    public String buildOpmlXml(List<SourceEntity> rssSources) {
        try {
            DocumentBuilderFactory dbf = createSafeDocumentBuilderFactory();
            Document doc = dbf.newDocumentBuilder().newDocument();

            Element opml = doc.createElement("opml");
            opml.setAttribute("version", "2.0");
            doc.appendChild(opml);

            Element head = doc.createElement("head");
            opml.appendChild(head);

            Element title = doc.createElement("title");
            title.setTextContent("Fathom RSS Subscriptions");
            head.appendChild(title);

            Element dateCreated = doc.createElement("dateCreated");
            dateCreated.setTextContent(OffsetDateTime.now(ZoneOffset.UTC).format(DateTimeFormatter.RFC_1123_DATE_TIME));
            head.appendChild(dateCreated);

            Element body = doc.createElement("body");
            opml.appendChild(body);

            Map<String, List<SourceEntity>> grouped = new LinkedHashMap<>();
            for (SourceEntity source : rssSources) {
                if (source == null || source.getEndpoint() == null || source.getEndpoint().isBlank()) {
                    continue;
                }
                String packCode = (source.getPackCode() != null && !source.getPackCode().isBlank())
                        ? source.getPackCode().trim()
                        : "ai_engineering";
                grouped.computeIfAbsent(packCode, k -> new ArrayList<>()).add(source);
            }

            for (Map.Entry<String, List<SourceEntity>> entry : grouped.entrySet()) {
                String packCode = entry.getKey();
                String[] packMeta = FathomQueryService.PACK_CATALOG.get(packCode);
                String displayTitle = packMeta != null ? packMeta[0] : packCode;

                Element groupOutline = doc.createElement("outline");
                groupOutline.setAttribute("text", packCode);
                groupOutline.setAttribute("title", displayTitle);
                groupOutline.setAttribute("category", packCode);
                body.appendChild(groupOutline);

                for (SourceEntity source : entry.getValue()) {
                    String name = (source.getName() != null && !source.getName().isBlank())
                            ? source.getName().trim()
                            : source.getEndpoint().trim();
                    Element feedOutline = doc.createElement("outline");
                    feedOutline.setAttribute("type", "rss");
                    feedOutline.setAttribute("text", name);
                    feedOutline.setAttribute("title", name);
                    feedOutline.setAttribute("xmlUrl", source.getEndpoint().trim());
                    groupOutline.appendChild(feedOutline);
                }
            }

            TransformerFactory tf = TransformerFactory.newInstance();
            tf.setFeature(XMLConstants.FEATURE_SECURE_PROCESSING, true);
            Transformer transformer = tf.newTransformer();
            transformer.setOutputProperty(OutputKeys.ENCODING, "UTF-8");
            transformer.setOutputProperty(OutputKeys.INDENT, "yes");
            transformer.setOutputProperty("{http://xml.apache.org/xslt}indent-amount", "2");

            StringWriter writer = new StringWriter();
            transformer.transform(new DOMSource(doc), new StreamResult(writer));
            return writer.toString();
        } catch (Exception e) {
            throw new IllegalStateException("Failed to build OPML 2.0 XML", e);
        }
    }

    public OpmlImportResponse importOpml(String opmlXml, String defaultPackCode) {
        String fallbackPack = (defaultPackCode != null && !defaultPackCode.isBlank())
                ? defaultPackCode.trim()
                : "ai_engineering";

        List<ParsedOpmlFeed> parsedFeeds = parseOpml(opmlXml, fallbackPack);

        Set<String> existingEndpoints = new HashSet<>();
        for (SourceEntity existing : sourceMapper.selectList(null)) {
            if (existing.getEndpoint() != null && !existing.getEndpoint().isBlank()) {
                existingEndpoints.add(existing.getEndpoint().trim());
            }
        }

        OffsetDateTime now = OffsetDateTime.now();
        int importedCount = 0;
        int skippedCount = 0;
        List<SourceEntity> importedSources = new ArrayList<>();

        for (ParsedOpmlFeed feed : parsedFeeds) {
            String endpoint = feed.xmlUrl().trim();
            if (!isValidHttpUrl(endpoint) || !existingEndpoints.add(endpoint)) {
                skippedCount++;
                continue;
            }

            SourceEntity entity = new SourceEntity();
            entity.setPackCode(feed.packCode());
            entity.setSourceType("rss");
            entity.setName(truncate(feed.name(), 200));
            entity.setEndpoint(endpoint);
            Map<String, Object> config = new LinkedHashMap<>();
            config.put("defaultContentType", "article");
            config.put("provenance", "engineering_blog");
            config.put("maxItems", 8);
            entity.setConfigJson(config);
            entity.setFetchIntervalMin(120);
            entity.setEnabled(true);
            entity.setCreatedAt(now);
            entity.setUpdatedAt(now);

            sourceMapper.insert(entity);
            importedSources.add(entity);
            importedCount++;
        }

        return new OpmlImportResponse(importedCount, skippedCount, importedSources);
    }

    public List<ParsedOpmlFeed> parseOpml(String opmlXml, String defaultPackCode) {
        if (opmlXml == null || opmlXml.isBlank()) {
            throw new IllegalArgumentException("OPML XML content must not be blank");
        }
        String fallbackPack = (defaultPackCode != null && !defaultPackCode.isBlank())
                ? defaultPackCode.trim()
                : "ai_engineering";

        Document doc;
        try {
            DocumentBuilderFactory factory = createSafeDocumentBuilderFactory();
            String cleaned = opmlXml.startsWith("\uFEFF") ? opmlXml.substring(1) : opmlXml;
            doc = factory.newDocumentBuilder()
                    .parse(new ByteArrayInputStream(cleaned.trim().getBytes(StandardCharsets.UTF_8)));
        } catch (Exception e) {
            throw new IllegalArgumentException("Invalid or unsafe OPML XML: " + e.getMessage(), e);
        }

        Element root = doc.getDocumentElement();
        if (root == null || !"opml".equalsIgnoreCase(localName(root))) {
            throw new IllegalArgumentException("Invalid OPML document: root element must be <opml>");
        }

        List<ParsedOpmlFeed> feeds = new ArrayList<>();
        NodeList children = root.getChildNodes();
        for (int i = 0; i < children.getLength(); i++) {
            Node n = children.item(i);
            if (n instanceof Element el && "body".equalsIgnoreCase(localName(el))) {
                collectOutlines(el, null, fallbackPack, feeds);
            }
        }
        return feeds;
    }

    private void collectOutlines(Element parent, String inheritedPack, String fallbackPack, List<ParsedOpmlFeed> out) {
        NodeList children = parent.getChildNodes();
        for (int i = 0; i < children.getLength(); i++) {
            Node n = children.item(i);
            if (!(n instanceof Element el) || !"outline".equalsIgnoreCase(localName(el))) {
                continue;
            }

            String xmlUrl = getAttrIgnoreCase(el, "xmlUrl");
            String text = getAttrIgnoreCase(el, "text");
            String title = getAttrIgnoreCase(el, "title");
            String category = getAttrIgnoreCase(el, "category");

            String detectedPack = resolveKnownPack(category, text, title);
            String effectivePack = detectedPack != null ? detectedPack : inheritedPack;

            if (!xmlUrl.isBlank()) {
                String feedName = !title.isBlank() ? title : (!text.isBlank() ? text : hostFallback(xmlUrl));
                String finalPack = effectivePack != null ? effectivePack : fallbackPack;
                out.add(new ParsedOpmlFeed(feedName.trim(), xmlUrl.trim(), finalPack));
            }

            collectOutlines(el, effectivePack, fallbackPack, out);
        }
    }

    private String resolveKnownPack(String... candidates) {
        for (String candidate : candidates) {
            if (candidate == null || candidate.isBlank()) continue;
            String trimmed = candidate.trim();
            for (Map.Entry<String, String[]> entry : FathomQueryService.PACK_CATALOG.entrySet()) {
                if (entry.getKey().equalsIgnoreCase(trimmed) || entry.getValue()[0].equalsIgnoreCase(trimmed)) {
                    return entry.getKey();
                }
            }
        }
        return null;
    }

    private String getAttrIgnoreCase(Element el, String attrName) {
        if (el.hasAttribute(attrName)) {
            return el.getAttribute(attrName).trim();
        }
        NamedNodeMap attrs = el.getAttributes();
        for (int i = 0; i < attrs.getLength(); i++) {
            Node attr = attrs.item(i);
            if (attrName.equalsIgnoreCase(attr.getNodeName())) {
                return attr.getNodeValue() != null ? attr.getNodeValue().trim() : "";
            }
        }
        return "";
    }

    private boolean isValidHttpUrl(String rawUrl) {
        try {
            URI uri = URI.create(rawUrl);
            String scheme = uri.getScheme();
            return scheme != null
                    && ("http".equalsIgnoreCase(scheme) || "https".equalsIgnoreCase(scheme))
                    && uri.getHost() != null
                    && !uri.getHost().isBlank();
        } catch (Exception e) {
            return false;
        }
    }

    private String hostFallback(String url) {
        try {
            URI uri = URI.create(url);
            return uri.getHost() != null ? uri.getHost() : url;
        } catch (Exception e) {
            return url;
        }
    }

    private DocumentBuilderFactory createSafeDocumentBuilderFactory() throws Exception {
        DocumentBuilderFactory factory = DocumentBuilderFactory.newInstance();
        factory.setNamespaceAware(true);
        factory.setXIncludeAware(false);
        factory.setExpandEntityReferences(false);
        factory.setFeature(XMLConstants.FEATURE_SECURE_PROCESSING, true);
        factory.setFeature("http://apache.org/xml/features/disallow-doctype-decl", true);
        factory.setFeature("http://xml.org/sax/features/external-general-entities", false);
        factory.setFeature("http://xml.org/sax/features/external-parameter-entities", false);
        factory.setFeature("http://apache.org/xml/features/nonvalidating/load-external-dtd", false);
        return factory;
    }

    private String localName(Element el) {
        return el.getLocalName() != null ? el.getLocalName() : el.getTagName();
    }

    private String truncate(String value, int max) {
        if (value == null) return "";
        return value.length() <= max ? value : value.substring(0, max - 1) + "…";
    }
}
