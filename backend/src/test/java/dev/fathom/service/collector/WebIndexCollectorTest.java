package dev.fathom.service.collector;

import org.junit.jupiter.api.Test;
import org.springframework.web.client.RestClient;

import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

class WebIndexCollectorTest {

    private final WebIndexCollector collector = new WebIndexCollector(RestClient.builder().build());

    @Test
    void supportsWebIndexAndAnthropicEngineeringTypes() {
        assertThat(collector.supports("web_index")).isTrue();
        assertThat(collector.supports("anthropic_engineering")).isTrue();
        assertThat(collector.supports("rss")).isFalse();
    }

    @Test
    void parsesAnthropicEngineeringArticleCardsAndAppliesPrefixFilters() {
        String html = """
                <!DOCTYPE html>
                <html lang="en">
                <head><title>Engineering \\ Anthropic</title></head>
                <body>
                  <nav>
                    <a href="/engineering">Engineering</a>
                    <a href="/research/team/alignment">Alignment Team</a>
                  </nav>
                  <main>
                    <article class="card">
                      <header><time>Nov 25, 2026</time></header>
                      <h3><a href="/research/migrating-api-to-rust">Migrating our Messages API to Rust</a></h3>
                    </article>
                    <article class="card">
                      <header><time>Nov 6, 2026</time></header>
                      <h3><a href="/research/components-of-agent-memory?utm_source=home">The components of agent memory</a></h3>
                      <p>Deep dive into episodic, semantic, and working memory layouts for long-running agents.</p>
                    </article>
                    <article class="card">
                      <header><time>Oct 1, 2026</time></header>
                      <h3><a href="/research/team/frontier-red-team">Frontier Red Team</a></h3>
                    </article>
                    <article class="card">
                      <header><time>Sep 15, 2026</time></header>
                      <h3><a href="/research/migrating-api-to-rust">Duplicate Link</a></h3>
                    </article>
                    <article class="card">
                      <header><time>Mar 24, 2026</time></header>
                      <h3><a href="/research/harness-design-long-running-apps">Harness design for long-running application development</a></h3>
                    </article>
                  </main>
                </body>
                </html>
                """;

        List<CollectedSignal> signals = collector.parseIndexHtml(
                html,
                "https://www.anthropic.com/engineering",
                "Anthropic Engineering",
                "article",
                "official",
                10,
                List.of("/research/", "/engineering/"),
                List.of("/research/team/")
        );

        assertThat(signals).hasSize(3);

        CollectedSignal first = signals.get(0);
        assertThat(first.canonicalUrl()).isEqualTo("https://www.anthropic.com/research/migrating-api-to-rust");
        assertThat(first.title()).isEqualTo("Migrating our Messages API to Rust");
        assertThat(first.provenance()).isEqualTo("official");
        assertThat(first.contentType()).isEqualTo("article");
        assertThat(first.author()).isEqualTo("Anthropic Engineering");
        assertThat(first.publishedAt()).isEqualTo(OffsetDateTime.of(2026, 11, 25, 0, 0, 0, 0, ZoneOffset.UTC));
        assertThat(first.metadata()).containsEntry("source_format", "web_index");

        CollectedSignal second = signals.get(1);
        assertThat(second.canonicalUrl()).isEqualTo("https://www.anthropic.com/research/components-of-agent-memory");
        assertThat(second.rawSummary()).contains("episodic, semantic, and working memory");
        assertThat(second.publishedAt()).isEqualTo(OffsetDateTime.of(2026, 11, 6, 0, 0, 0, 0, ZoneOffset.UTC));

        CollectedSignal third = signals.get(2);
        assertThat(third.canonicalUrl()).isEqualTo("https://www.anthropic.com/research/harness-design-long-running-apps");
    }

    @Test
    void fallsBackToMainLinksWhenNoArticleTagsExist() {
        String html = """
                <html><body>
                  <header><a href="/engineering/nav-ignored">Navigation Item</a></header>
                  <main>
                    <a href="/engineering/context-engineering">Effective Context Engineering for AI Agents</a>
                    <a href="/engineering/evals-guide">Demystifying Evals for AI Agents</a>
                  </main>
                  <footer><a href="/engineering/footer-ignored">Footer Link</a></footer>
                </body></html>
                """;

        List<CollectedSignal> signals = collector.parseIndexHtml(
                html,
                "https://www.anthropic.com/engineering",
                "Anthropic Engineering",
                "article",
                "official",
                1,
                List.of("/engineering/"),
                List.of()
        );

        assertThat(signals).hasSize(1);
        assertThat(signals.get(0).canonicalUrl()).isEqualTo("https://www.anthropic.com/engineering/context-engineering");
        assertThat(signals.get(0).title()).isEqualTo("Effective Context Engineering for AI Agents");
    }

    @Test
    void returnsEmptyListOnBlankHtml() {
        assertThat(collector.parseIndexHtml("", "https://www.anthropic.com/engineering", "Anthropic", "article", "official", 5, List.of(), List.of()))
                .isEmpty();
    }
}
