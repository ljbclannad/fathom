package dev.fathom.controller;

import dev.fathom.service.RssFeedService;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.nio.charset.StandardCharsets;
import java.util.concurrent.TimeUnit;

@RestController
@RequestMapping("/api")
public class FeedController {

    private static final MediaType RSS_XML_UTF8 = new MediaType("application", "rss+xml", StandardCharsets.UTF_8);

    private final RssFeedService rssFeedService;

    public FeedController(RssFeedService rssFeedService) {
        this.rssFeedService = rssFeedService;
    }

    @GetMapping(value = "/feed.xml", produces = "application/rss+xml; charset=UTF-8")
    public ResponseEntity<byte[]> getCuratedRssFeed(
            @RequestParam(required = false) String pack,
            @RequestParam(required = false) String minScore,
            @RequestParam(required = false) String limit,
            @RequestParam(required = false) String lang,
            @RequestParam(required = false) String q,
            HttpServletRequest request) {
        int parsedMinScore = RssFeedService.parseMinScore(minScore);
        int parsedLimit = RssFeedService.parseLimit(limit);
        String normalizedLang = RssFeedService.normalizeLang(lang);
        String normalizedQuery = RssFeedService.normalizeQuery(q);
        String origin = extractRequestOrigin(request);

        String xml = rssFeedService.generateCuratedRssXml(
                pack,
                parsedMinScore,
                parsedLimit,
                normalizedLang,
                normalizedQuery,
                origin
        );

        HttpHeaders headers = new HttpHeaders();
        headers.setContentType(RSS_XML_UTF8);
        headers.setCacheControl(CacheControl.maxAge(300, TimeUnit.SECONDS).cachePublic());
        return ResponseEntity.ok()
                .headers(headers)
                .body(xml.getBytes(StandardCharsets.UTF_8));
    }

    private static String extractRequestOrigin(HttpServletRequest request) {
        if (request == null) {
            return null;
        }
        String scheme = request.getScheme();
        String host = request.getServerName();
        int port = request.getServerPort();
        if (scheme == null || host == null || host.isBlank()) {
            return null;
        }
        boolean standardPort = ("http".equalsIgnoreCase(scheme) && port == 80)
                || ("https".equalsIgnoreCase(scheme) && port == 443)
                || port <= 0;
        return standardPort ? (scheme + "://" + host) : (scheme + "://" + host + ":" + port);
    }
}
