package dev.fathom.service;

import dev.fathom.dto.ApiDtos.ProbePreviewItem;
import dev.fathom.dto.ApiDtos.ProbeSourceResponse;
import dev.fathom.service.collector.CollectedSignal;
import dev.fathom.service.collector.RssCollector;
import org.jsoup.Jsoup;
import org.jsoup.nodes.Document;
import org.jsoup.nodes.Element;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.InetAddress;
import java.net.URI;
import java.net.UnknownHostException;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.*;

/**
 * Auto-discovers RSS 2.0 / Atom 1.0 feeds from a direct feed URL or HTML website URL,
 * with SSRF validation, relative URL resolution, and common-path fallback probing.
 */
@Service
public class RssProbeService {

    private static final Logger log = LoggerFactory.getLogger(RssProbeService.class);

    static final List<String> COMMON_FEED_PATHS = List.of(
            "/feed",
            "/rss",
            "/rss.xml",
            "/atom.xml",
            "/index.xml"
    );

    private static final Set<String> FEED_MIME_TYPES = Set.of(
            "application/rss+xml",
            "application/atom+xml"
    );

    private static final int MAX_PREVIEW_ITEMS = 3;
    private static final int MAX_REDIRECTS = 3;
    private static final int MAX_BODY_BYTES = 2 * 1024 * 1024;
    private static final Duration CONNECT_TIMEOUT = Duration.ofSeconds(8);
    private static final Duration REQUEST_TIMEOUT = Duration.ofSeconds(10);

    @FunctionalInterface
    public interface HttpFetcher {
        Optional<FetchedDocument> fetch(URI uri);
    }

    @FunctionalInterface
    public interface HostResolver {
        InetAddress[] resolveAll(String host) throws UnknownHostException;
    }

    public record FetchedDocument(URI finalUri, String contentType, String body) {}

    private final RssCollector rssCollector;
    private final HttpFetcher httpFetcher;
    private final HostResolver hostResolver;

    @Autowired
    public RssProbeService(RssCollector rssCollector) {
        this.rssCollector = rssCollector;
        this.hostResolver = InetAddress::getAllByName;
        HttpClient httpClient = HttpClient.newBuilder()
                .connectTimeout(CONNECT_TIMEOUT)
                .followRedirects(HttpClient.Redirect.NEVER)
                .build();
        this.httpFetcher = uri -> fetchWithSafeRedirects(httpClient, uri);
    }

    RssProbeService(RssCollector rssCollector, HttpFetcher httpFetcher, HostResolver hostResolver) {
        this.rssCollector = rssCollector;
        this.httpFetcher = httpFetcher;
        this.hostResolver = hostResolver;
    }

    public ProbeSourceResponse probe(String rawUrl) {
        URI inputUri = validateSafeHttpUrl(rawUrl);
        Set<String> triedUrls = new LinkedHashSet<>();

        // 1. Fetch input URL and check if it is already a direct RSS/Atom feed
        triedUrls.add(inputUri.toString());
        Optional<FetchedDocument> initialDoc = httpFetcher.fetch(inputUri);
        if (initialDoc.isPresent()) {
            FetchedDocument doc = initialDoc.get();
            triedUrls.add(doc.finalUri().toString());
            Optional<ProbeSourceResponse> direct = tryBuildResponse(inputUri.toString(), doc.finalUri(), doc.body());
            if (direct.isPresent()) {
                return direct.get();
            }

            // 2. Inspect HTML <link rel="alternate" type="application/rss+xml|application/atom+xml">
            List<URI> discoveredLinks = discoverFeedLinks(doc.body(), doc.finalUri());
            for (URI candidate : discoveredLinks) {
                if (!triedUrls.add(candidate.toString())) {
                    continue;
                }
                Optional<ProbeSourceResponse> found = fetchAndParseCandidate(inputUri.toString(), candidate);
                if (found.isPresent()) {
                    return found.get();
                }
            }
        }

        // 3. Fallback to common feed paths
        URI baseForFallback = initialDoc.map(FetchedDocument::finalUri).orElse(inputUri);
        for (String path : COMMON_FEED_PATHS) {
            URI candidate = baseForFallback.resolve(path);
            if (!triedUrls.add(candidate.toString())) {
                continue;
            }
            Optional<ProbeSourceResponse> found = fetchAndParseCandidate(inputUri.toString(), candidate);
            if (found.isPresent()) {
                return found.get();
            }
        }

        throw new IllegalArgumentException("No valid RSS 2.0 or Atom feed discovered at: " + inputUri);
    }

    public List<URI> discoverFeedLinks(String html, URI baseUri) {
        if (html == null || html.isBlank() || baseUri == null) {
            return List.of();
        }
        Document doc = Jsoup.parse(html, baseUri.toString());
        List<URI> results = new ArrayList<>();
        Set<String> seen = new LinkedHashSet<>();

        for (Element link : doc.select("link[rel][href]")) {
            String rel = link.attr("rel").trim().toLowerCase(Locale.ROOT);
            if (!hasToken(rel, "alternate")) {
                continue;
            }
            String rawType = link.attr("type").trim().toLowerCase(Locale.ROOT);
            int semicolon = rawType.indexOf(';');
            String mimeType = semicolon >= 0 ? rawType.substring(0, semicolon).trim() : rawType;
            if (!FEED_MIME_TYPES.contains(mimeType)) {
                continue;
            }

            String rawHref = link.attr("href").trim();
            if (rawHref.isBlank()) {
                continue;
            }

            URI resolved = resolveHref(link, rawHref, baseUri);
            if (resolved == null) {
                continue;
            }
            String scheme = resolved.getScheme();
            if (scheme == null || (!scheme.equalsIgnoreCase("http") && !scheme.equalsIgnoreCase("https"))) {
                continue;
            }
            if (seen.add(resolved.toString())) {
                results.add(resolved);
            }
        }
        return results;
    }

    public URI validateSafeHttpUrl(String rawUrl) {
        if (rawUrl == null || rawUrl.isBlank()) {
            throw new IllegalArgumentException("URL must not be blank");
        }
        URI uri;
        try {
            uri = URI.create(rawUrl.trim()).normalize();
        } catch (Exception e) {
            throw new IllegalArgumentException("Invalid URL format: " + rawUrl);
        }

        String scheme = uri.getScheme();
        if (scheme == null || (!"http".equalsIgnoreCase(scheme) && !"https".equalsIgnoreCase(scheme))) {
            throw new IllegalArgumentException("Only http and https URLs are allowed");
        }

        String host = uri.getHost();
        if (host == null || host.isBlank()) {
            throw new IllegalArgumentException("URL must contain a valid host");
        }

        String lowerHost = host.toLowerCase(Locale.ROOT);
        if ("localhost".equals(lowerHost)
                || lowerHost.endsWith(".localhost")
                || lowerHost.endsWith(".local")
                || lowerHost.endsWith(".internal")) {
            throw new IllegalArgumentException("Local or private hostnames are not allowed: " + host);
        }

        try {
            InetAddress[] addresses = hostResolver.resolveAll(host);
            if (addresses == null || addresses.length == 0) {
                throw new IllegalArgumentException("Unable to resolve host: " + host);
            }
            for (InetAddress address : addresses) {
                if (isBlockedAddress(address)) {
                    throw new IllegalArgumentException("Blocked private or loopback address for host: " + host);
                }
            }
        } catch (UnknownHostException e) {
            throw new IllegalArgumentException("Unable to resolve host: " + host);
        }

        return uri;
    }

    static boolean isBlockedAddress(InetAddress address) {
        if (address.isAnyLocalAddress()
                || address.isLoopbackAddress()
                || address.isLinkLocalAddress()
                || address.isSiteLocalAddress()
                || address.isMulticastAddress()) {
            return true;
        }
        byte[] bytes = address.getAddress();
        if (bytes.length == 4) {
            int b0 = bytes[0] & 0xFF;
            int b1 = bytes[1] & 0xFF;
            // 0.0.0.0/8, 10.0.0.0/8, 100.64.0.0/10 (CGNAT), 127.0.0.0/8, 169.254.0.0/16, 172.16.0.0/12, 192.168.0.0/16
            if (b0 == 0 || b0 == 10 || b0 == 127) return true;
            if (b0 == 100 && (b1 & 0xC0) == 64) return true;
            if (b0 == 169 && b1 == 254) return true;
            if (b0 == 172 && b1 >= 16 && b1 <= 31) return true;
            if (b0 == 192 && b1 == 168) return true;
        } else if (bytes.length == 16) {
            // Unique local IPv6 fc00::/7
            int b0 = bytes[0] & 0xFF;
            if ((b0 & 0xFE) == 0xFC) return true;
        }
        return false;
    }

    private Optional<ProbeSourceResponse> fetchAndParseCandidate(String inputUrl, URI candidate) {
        try {
            URI safeCandidate = validateSafeHttpUrl(candidate.toString());
            Optional<FetchedDocument> fetched = httpFetcher.fetch(safeCandidate);
            if (fetched.isEmpty()) {
                return Optional.empty();
            }
            FetchedDocument doc = fetched.get();
            return tryBuildResponse(inputUrl, doc.finalUri(), doc.body());
        } catch (Exception e) {
            log.debug("Probe candidate skipped ({}): {}", candidate, e.getMessage());
            return Optional.empty();
        }
    }

    private Optional<ProbeSourceResponse> tryBuildResponse(String inputUrl, URI feedUri, String body) {
        if (body == null || body.isBlank()) {
            return Optional.empty();
        }
        Optional<RssCollector.ParsedFeed> parsedOpt = rssCollector.parseFeedMetadataAndItems(
                body,
                feedUri.getHost() != null ? feedUri.getHost() : "RSS Feed",
                "article",
                "engineering_blog",
                MAX_PREVIEW_ITEMS
        );
        if (parsedOpt.isEmpty()) {
            return Optional.empty();
        }
        RssCollector.ParsedFeed parsed = parsedOpt.get();
        String title = (parsed.title() != null && !parsed.title().isBlank())
                ? parsed.title().trim()
                : (feedUri.getHost() != null ? feedUri.getHost() : feedUri.toString());

        List<ProbePreviewItem> previews = parsed.items().stream()
                .limit(MAX_PREVIEW_ITEMS)
                .map(this::toPreviewItem)
                .toList();

        return Optional.of(new ProbeSourceResponse(
                inputUrl,
                feedUri.toString(),
                title,
                parsed.feedType(),
                previews
        ));
    }

    private ProbePreviewItem toPreviewItem(CollectedSignal signal) {
        return new ProbePreviewItem(signal.title(), signal.canonicalUrl(), signal.publishedAt());
    }

    private Optional<FetchedDocument> fetchWithSafeRedirects(HttpClient client, URI initialUri) {
        URI current = initialUri;
        for (int hop = 0; hop <= MAX_REDIRECTS; hop++) {
            try {
                HttpRequest request = HttpRequest.newBuilder(current)
                        .timeout(REQUEST_TIMEOUT)
                        .header("User-Agent", "FathomRadar/0.2 (+https://github.com/fathom-radar/fathom)")
                        .header("Accept", "application/rss+xml, application/atom+xml, application/xml, text/xml, text/html;q=0.9, */*;q=0.8")
                        .GET()
                        .build();

                HttpResponse<InputStream> response = client.send(request, HttpResponse.BodyHandlers.ofInputStream());
                int status = response.statusCode();
                if (status >= 300 && status < 400) {
                    closeQuietly(response.body());
                    Optional<String> location = response.headers().firstValue("location");
                    if (location.isEmpty() || location.get().isBlank()) {
                        return Optional.empty();
                    }
                    URI next = current.resolve(location.get().trim());
                    current = validateSafeHttpUrl(next.toString());
                    continue;
                }
                if (status < 200 || status >= 300) {
                    closeQuietly(response.body());
                    return Optional.empty();
                }

                String body = readLimitedUtf8(response.body());
                String contentType = response.headers().firstValue("content-type").orElse("");
                return Optional.of(new FetchedDocument(current, contentType, body));
            } catch (Exception e) {
                log.debug("HTTP fetch failed during RSS probe for {}: {}", current, e.getMessage());
                return Optional.empty();
            }
        }
        return Optional.empty();
    }

    private String readLimitedUtf8(InputStream in) throws IOException {
        try (InputStream stream = in; ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            byte[] buf = new byte[8192];
            int total = 0;
            int read;
            while ((read = stream.read(buf)) != -1) {
                int remaining = MAX_BODY_BYTES - total;
                if (remaining <= 0) {
                    break;
                }
                int toWrite = Math.min(read, remaining);
                out.write(buf, 0, toWrite);
                total += toWrite;
            }
            return out.toString(StandardCharsets.UTF_8);
        }
    }

    private void closeQuietly(InputStream in) {
        if (in != null) {
            try {
                in.close();
            } catch (IOException ignored) {
            }
        }
    }

    private URI resolveHref(Element link, String rawHref, URI baseUri) {
        try {
            String abs = link.absUrl("href");
            if (abs != null && !abs.isBlank()) {
                return URI.create(abs.trim()).normalize();
            }
        } catch (Exception ignored) {
        }
        try {
            return baseUri.resolve(rawHref).normalize();
        } catch (Exception e) {
            return null;
        }
    }

    private boolean hasToken(String spaceSeparated, String target) {
        for (String token : spaceSeparated.split("\\s+")) {
            if (target.equalsIgnoreCase(token.trim())) {
                return true;
            }
        }
        return false;
    }
}
