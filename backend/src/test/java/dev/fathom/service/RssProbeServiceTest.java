package dev.fathom.service;

import dev.fathom.dto.ApiDtos.ProbeSourceResponse;
import dev.fathom.service.collector.RssCollector;
import org.junit.jupiter.api.Test;
import org.springframework.web.client.RestClient;

import java.net.InetAddress;
import java.net.URI;
import java.util.List;
import java.util.Map;
import java.util.Optional;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class RssProbeServiceTest {

    private static final RssCollector RSS_COLLECTOR = new RssCollector(RestClient.builder().build());

    private static final RssProbeService.HostResolver PUBLIC_RESOLVER = host -> {
        if ("localhost".equalsIgnoreCase(host) || "127.0.0.1".equals(host)) {
            return new InetAddress[]{InetAddress.getByAddress(new byte[]{127, 0, 0, 1})};
        }
        if ("169.254.169.254".equals(host)) {
            return new InetAddress[]{InetAddress.getByAddress(new byte[]{(byte) 169, (byte) 254, (byte) 169, (byte) 254})};
        }
        if ("10.0.0.5".equals(host)) {
            return new InetAddress[]{InetAddress.getByAddress(new byte[]{10, 0, 0, 5})};
        }
        if ("192.168.1.10".equals(host)) {
            return new InetAddress[]{InetAddress.getByAddress(new byte[]{(byte) 192, (byte) 168, 1, 10})};
        }
        // Public TEST-NET-2 IP 198.51.100.42
        return new InetAddress[]{InetAddress.getByAddress(new byte[]{(byte) 198, 51, 100, 42})};
    };

    private static final String SAMPLE_RSS = """
            <?xml version="1.0" encoding="UTF-8"?>
            <rss version="2.0">
              <channel>
                <title>Systems Engineering Blog</title>
                <item>
                  <title>Post 1</title>
                  <link>https://eng.example.com/posts/1</link>
                  <pubDate>Tue, 10 Nov 2026 12:00:00 GMT</pubDate>
                </item>
                <item>
                  <title>Post 2</title>
                  <link>https://eng.example.com/posts/2</link>
                  <pubDate>Mon, 09 Nov 2026 12:00:00 GMT</pubDate>
                </item>
                <item>
                  <title>Post 3</title>
                  <link>https://eng.example.com/posts/3</link>
                  <pubDate>Sun, 08 Nov 2026 12:00:00 GMT</pubDate>
                </item>
                <item>
                  <title>Post 4</title>
                  <link>https://eng.example.com/posts/4</link>
                  <pubDate>Sat, 07 Nov 2026 12:00:00 GMT</pubDate>
                </item>
              </channel>
            </rss>
            """;

    private static final String SAMPLE_ATOM = """
            <?xml version="1.0" encoding="UTF-8"?>
            <feed xmlns="http://www.w3.org/2005/Atom">
              <title>Atom Signals</title>
              <entry>
                <title>Agent Harnesses Deep Dive</title>
                <link rel="alternate" href="https://eng.example.com/articles/harnesses"/>
                <published>2026-11-12T10:00:00Z</published>
              </entry>
            </feed>
            """;

    @Test
    void probesDirectRssFeedAndCapsPreviewToThreeItems() {
        Map<String, String> responses = Map.of("https://eng.example.com/rss.xml", SAMPLE_RSS);
        RssProbeService service = new RssProbeService(
                RSS_COLLECTOR,
                uri -> Optional.ofNullable(responses.get(uri.toString()))
                        .map(body -> new RssProbeService.FetchedDocument(uri, "application/rss+xml", body)),
                PUBLIC_RESOLVER
        );

        ProbeSourceResponse res = service.probe("https://eng.example.com/rss.xml");

        assertThat(res.inputUrl()).isEqualTo("https://eng.example.com/rss.xml");
        assertThat(res.feedUrl()).isEqualTo("https://eng.example.com/rss.xml");
        assertThat(res.title()).isEqualTo("Systems Engineering Blog");
        assertThat(res.feedType()).isEqualTo("rss");
        assertThat(res.previewItems()).hasSize(3);
        assertThat(res.previewItems().get(0).title()).isEqualTo("Post 1");
    }

    @Test
    void discoversAlternateLinkWithRelativeUrlResolution() {
        String html = """
                <!doctype html>
                <html>
                  <head>
                    <title>Eng Blog</title>
                    <link rel="stylesheet" href="/app.css" />
                    <link rel="alternate" type="application/atom+xml; charset=utf-8" href="../feeds/atom.xml" />
                  </head>
                  <body><h1>Hello</h1></body>
                </html>
                """;

        Map<String, String> responses = Map.of(
                "https://eng.example.com/blog/latest/", html,
                "https://eng.example.com/blog/feeds/atom.xml", SAMPLE_ATOM
        );

        RssProbeService service = new RssProbeService(
                RSS_COLLECTOR,
                uri -> Optional.ofNullable(responses.get(uri.toString()))
                        .map(body -> new RssProbeService.FetchedDocument(uri, "text/html", body)),
                PUBLIC_RESOLVER
        );

        List<URI> links = service.discoverFeedLinks(html, URI.create("https://eng.example.com/blog/latest/"));
        assertThat(links).containsExactly(URI.create("https://eng.example.com/blog/feeds/atom.xml"));

        ProbeSourceResponse res = service.probe("https://eng.example.com/blog/latest/");
        assertThat(res.feedUrl()).isEqualTo("https://eng.example.com/blog/feeds/atom.xml");
        assertThat(res.title()).isEqualTo("Atom Signals");
        assertThat(res.feedType()).isEqualTo("atom");
        assertThat(res.previewItems()).hasSize(1);
        assertThat(res.previewItems().get(0).url()).isEqualTo("https://eng.example.com/articles/harnesses");
    }

    @Test
    void fallsBackToCommonPathsWhenHtmlHasNoAlternateLinks() {
        String html = "<html><head><title>Plain Site</title></head><body>No feed links here.</body></html>";
        Map<String, String> responses = Map.of(
                "https://eng.example.com/about", html,
                "https://eng.example.com/index.xml", SAMPLE_RSS
        );

        RssProbeService service = new RssProbeService(
                RSS_COLLECTOR,
                uri -> Optional.ofNullable(responses.get(uri.toString()))
                        .map(body -> new RssProbeService.FetchedDocument(uri, "text/html", body)),
                PUBLIC_RESOLVER
        );

        ProbeSourceResponse res = service.probe("https://eng.example.com/about");

        assertThat(res.feedUrl()).isEqualTo("https://eng.example.com/index.xml");
        assertThat(res.feedType()).isEqualTo("rss");
        assertThat(res.title()).isEqualTo("Systems Engineering Blog");
    }

    @Test
    void blocksSsrfAndNonHttpSchemes() {
        RssProbeService service = new RssProbeService(
                RSS_COLLECTOR,
                uri -> Optional.empty(),
                PUBLIC_RESOLVER
        );

        assertThatThrownBy(() -> service.validateSafeHttpUrl("file:///etc/passwd"))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("http");
        assertThatThrownBy(() -> service.validateSafeHttpUrl("ftp://eng.example.com/feed.xml"))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> service.validateSafeHttpUrl("http://localhost:8080/api/items"))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> service.validateSafeHttpUrl("http://127.0.0.1/feed"))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> service.validateSafeHttpUrl("http://169.254.169.254/latest/meta-data/"))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> service.validateSafeHttpUrl("http://10.0.0.5/rss"))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> service.validateSafeHttpUrl("http://192.168.1.10/rss"))
                .isInstanceOf(IllegalArgumentException.class);
    }
}
