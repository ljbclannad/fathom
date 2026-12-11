package dev.fathom.service.collector;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;
import org.springframework.web.client.RestClient;

import java.util.List;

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
}
