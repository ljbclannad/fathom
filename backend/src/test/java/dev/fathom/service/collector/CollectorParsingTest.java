package dev.fathom.service.collector;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;
import org.springframework.web.client.RestClient;

import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.atomic.AtomicInteger;

import static org.assertj.core.api.Assertions.assertThat;

class CollectorParsingTest {

    private final RssCollector rssCollector = new RssCollector(RestClient.builder().build());
    private final HackerNewsCollector hnCollector = new HackerNewsCollector(RestClient.builder().build(), new ObjectMapper());

    @Test
    void parsesRss2FeedCleanly() {
        String rssXml = """
                <?xml version="1.0" encoding="UTF-8"?>
                <rss version="2.0">
                  <channel>
                    <title>AI Engineering Notes</title>
                    <item>
                      <title>Practical LLM Evals</title>
                      <link>https://example.dev/posts/evals/?utm_source=rss</link>
                      <author>Hamel Husain</author>
                      <pubDate>Tue, 10 Nov 2026 12:00:00 GMT</pubDate>
                      <description><![CDATA[<p>Start with <strong>error analysis</strong> on real traces.</p>]]></description>
                    </item>
                  </channel>
                </rss>
                """;

        List<CollectedSignal> signals = rssCollector.parseFeedXml(rssXml, "Default Blog", "article", "engineering_blog", 5);

        assertThat(signals).hasSize(1);
        CollectedSignal s = signals.get(0);
        assertThat(s.title()).isEqualTo("Practical LLM Evals");
        assertThat(s.canonicalUrl()).isEqualTo("https://example.dev/posts/evals");
        assertThat(s.author()).isEqualTo("Hamel Husain");
        assertThat(s.rawSummary()).contains("error analysis");
        assertThat(s.metadata()).containsEntry("feed_format", "rss");
    }

    @Test
    void parsesAtomFeedCleanly() {
        String atomXml = """
                <?xml version="1.0" encoding="utf-8"?>
                <feed xmlns="http://www.w3.org/2005/Atom">
                  <title>Simon Willison's Weblog</title>
                  <entry>
                    <title>Designing Context Budgets for Coding Agents</title>
                    <link rel="alternate" href="https://simonwillison.net/2026/Nov/context-budgets/"/>
                    <author><name>Simon Willison</name></author>
                    <published>2026-11-12T08:30:00Z</published>
                    <summary type="html">&lt;p&gt;Keep tool outputs concise.&lt;/p&gt;</summary>
                  </entry>
                </feed>
                """;

        List<CollectedSignal> signals = rssCollector.parseFeedXml(atomXml, "Simon", "article", "engineering_blog", 5);

        assertThat(signals).hasSize(1);
        CollectedSignal s = signals.get(0);
        assertThat(s.title()).isEqualTo("Designing Context Budgets for Coding Agents");
        assertThat(s.canonicalUrl()).isEqualTo("https://simonwillison.net/2026/Nov/context-budgets");
        assertThat(s.author()).isEqualTo("Simon Willison");
        assertThat(s.rawSummary()).isEqualTo("Keep tool outputs concise.");
        assertThat(s.metadata()).containsEntry("feed_format", "atom");
    }

    @Test
    void parsesHackerNewsAlgoliaResponse() {
        String algoliaJson = """
                {
                  "hits": [
                    {
                      "objectID": "42900123",
                      "title": "Show HN: Lightweight MCP Harness in Rust",
                      "url": "https://github.com/acme/mcp-harness.git",
                      "author": "pg_builder",
                      "points": 185,
                      "num_comments": 64,
                      "created_at_i": 1762800000
                    }
                  ]
                }
                """;

        List<CollectedSignal> signals = hnCollector.parseAlgoliaResponse(algoliaJson, "repo", "community");

        assertThat(signals).hasSize(1);
        CollectedSignal s = signals.get(0);
        assertThat(s.canonicalUrl()).isEqualTo("https://github.com/acme/mcp-harness");
        assertThat(s.contentType()).isEqualTo("harness");
        assertThat(s.metadata()).containsEntry("hn_points", 185);
        assertThat(s.metadata()).containsEntry("hn_comments", 64);
    }

    @Test
    void extractsCleanArticleTextFromHtmlAndDegradesGracefullyOnEmptyOrNonHtml() {
        String html = """
                <!doctype html>
                <html>
                  <head>
                    <meta name="description" content="Fallback description" />
                    <style>.hidden { display: none; }</style>
                  </head>
                  <body>
                    <header><nav>Home Pricing Docs Sign In</nav></header>
                    <article>
                      <h1>Introducing GPT-6.3 Astra</h1>
                      <script>window.__NEXT_DATA__ = { secret: true };</script>
                      <noscript>Enable JS</noscript>
                      <p>Today we are releasing GPT-6.3 Astra with a 25% API speed increase and 1/10 cost per task on Terminal-Bench 4.1.</p>
                      <p>Developers can access the model immediately via the Responses API.</p>
                    </article>
                    <footer>Copyright OpenAI Privacy Terms</footer>
                  </body>
                </html>
                """;

        String extracted = RssCollector.extractArticleTextFromHtml(html);
        assertThat(extracted)
                .contains("Introducing GPT-6.3 Astra")
                .contains("25% API speed increase")
                .contains("Terminal-Bench 4.1")
                .doesNotContain("__NEXT_DATA__")
                .doesNotContain("Home Pricing Docs")
                .doesNotContain("Copyright OpenAI")
                .doesNotContain("Enable JS");

        // Fallback to meta description + <p> when no <article> or <main> exists
        String fallbackHtml = """
                <html>
                  <head><meta property="og:description" content="Benchmark overview for coding agents." /></head>
                  <body>
                    <nav>Navigation links</nav>
                    <div class="post"><p>Concrete SWE-bench and latency findings.</p></div>
                  </body>
                </html>
                """;
        String fallbackText = RssCollector.extractArticleTextFromHtml(fallbackHtml);
        assertThat(fallbackText)
                .contains("Benchmark overview for coding agents.")
                .contains("Concrete SWE-bench and latency findings.")
                .doesNotContain("Navigation links");

        // Graceful degradation on empty / non-HTML inputs
        assertThat(RssCollector.extractArticleTextFromHtml("")).isEmpty();
        assertThat(RssCollector.extractArticleTextFromHtml("   ")).isEmpty();
        assertThat(RssCollector.extractArticleTextFromHtml(null)).isEmpty();
        assertThat(RssCollector.extractArticleTextFromHtml("{\"error\":\"forbidden\"}")).isEmpty();
        assertThat(RssCollector.extractArticleTextFromHtml("Plain text without any markup")).isEmpty();
    }

    @Test
    void enrichShortSignalsCapsAtFiveAndFailsSilentlyOnErrors() {
        AtomicInteger fetchCalls = new AtomicInteger();
        RssCollector collectorWithMockFetcher = new RssCollector(
                RestClient.builder().build(),
                url -> {
                    int call = fetchCalls.incrementAndGet();
                    if (call == 2) {
                        throw new RuntimeException("Simulated HTTP 403 Cloudflare block");
                    }
                    return Optional.of("<article><p>" + "Detailed technical benchmark analysis for " + url + ". ".repeat(8) + "</p></article>");
                }
        );

        List<CollectedSignal> inputs = new ArrayList<>();
        for (int i = 1; i <= 7; i++) {
            inputs.add(new CollectedSignal(
                    "https://openai.com/index/post-" + i,
                    "article",
                    "official",
                    "Post " + i,
                    "OpenAI",
                    "Short teaser " + i,
                    "Short teaser " + i,
                    Map.of("feed_format", "rss"),
                    OffsetDateTime.now()
            ));
        }

        List<CollectedSignal> result = collectorWithMockFetcher.enrichShortSignals(inputs);
        assertThat(result).hasSize(7);
        assertThat(fetchCalls.get()).isEqualTo(RssCollector.MAX_ENRICHMENTS_PER_FEED);

        // Item 1 enriched while preserving original rawSummary
        assertThat(result.get(0).rawContent()).contains("Detailed technical benchmark analysis");
        assertThat(result.get(0).rawSummary()).isEqualTo("Short teaser 1");
        assertThat(result.get(0).metadata()).containsEntry("content_enriched", true);

        // Item 2 failed silently and kept original teaser
        assertThat(result.get(1).rawContent()).isEqualTo("Short teaser 2");
        assertThat(result.get(1).metadata()).doesNotContainKey("content_enriched");

        // Items 6 & 7 skipped due to max-5 enrichment cap
        assertThat(result.get(5).rawContent()).isEqualTo("Short teaser 6");
        assertThat(result.get(6).rawContent()).isEqualTo("Short teaser 7");
    }
}
