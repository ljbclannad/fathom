package dev.fathom.service.collector;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import dev.fathom.config.FathomProperties;
import dev.fathom.service.github.GitHubUrlCanonicalizer;
import org.junit.jupiter.api.Test;
import org.springframework.web.client.RestClient;

import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

class GitHubReleaseCollectorTest {

    private final ObjectMapper objectMapper = new ObjectMapper();
    private final GitHubReleaseCollector collector =
            new GitHubReleaseCollector(RestClient.builder().build(), new FathomProperties());

    @Test
    void skipsNoisyAutomatedPrereleasesWhileKeepingGenuineReleasesAndInformativePrereleases() throws Exception {
        String releasesJson = """
                [
                  {
                    "draft": true,
                    "prerelease": false,
                    "html_url": "https://github.com/acme/agent-cli/releases/tag/v2.0.0-draft",
                    "tag_name": "v2.0.0-draft",
                    "name": "Draft Release",
                    "body": "Detailed draft notes with more than sixty characters of engineering content.",
                    "author": { "login": "maintainer" },
                    "published_at": "2026-12-11T10:00:00Z"
                  },
                  {
                    "draft": false,
                    "prerelease": true,
                    "html_url": "https://github.com/acme/agent-cli/releases/tag/v1.9.0-canary.42",
                    "tag_name": "v1.9.0-canary.42",
                    "name": "Canary Build 42",
                    "body": "Even with a long changelog over sixty characters, canary prerelease tags are automated noise.",
                    "author": { "login": "github-actions[bot]" },
                    "published_at": "2026-12-11T09:00:00Z"
                  },
                  {
                    "draft": false,
                    "prerelease": true,
                    "html_url": "https://github.com/acme/agent-cli/releases/tag/nightly-20261211",
                    "tag_name": "nightly-20261211",
                    "name": "Nightly Build",
                    "body": "Detailed automated nightly build artifacts and commit list exceeding sixty characters.",
                    "author": { "login": "github-actions[bot]" },
                    "published_at": "2026-12-11T08:00:00Z"
                  },
                  {
                    "draft": false,
                    "prerelease": true,
                    "html_url": "https://github.com/acme/agent-cli/releases/tag/v2.0.0-alpha.1",
                    "tag_name": "v2.0.0-alpha.1",
                    "name": "v2.0.0-alpha.1",
                    "body": "Early experimental alpha release with detailed technical notes over sixty characters.",
                    "author": { "login": "maintainer" },
                    "published_at": "2026-12-11T07:00:00Z"
                  },
                  {
                    "draft": false,
                    "prerelease": true,
                    "html_url": "https://github.com/acme/agent-cli/releases/tag/v2.0.0-snapshot",
                    "tag_name": "v2.0.0-snapshot",
                    "name": "Snapshot",
                    "body": "Snapshot build with full commit summary exceeding sixty characters in length.",
                    "author": { "login": "ci-bot" },
                    "published_at": "2026-12-11T06:00:00Z"
                  },
                  {
                    "draft": false,
                    "prerelease": true,
                    "html_url": "https://github.com/acme/agent-cli/releases/tag/v2.0.0-dev-123",
                    "tag_name": "v2.0.0-dev-123",
                    "name": "v2.0.0-dev-123",
                    "body": "Dev build 123 with automated commit list exceeding sixty characters in length.",
                    "author": { "login": "ci-bot" },
                    "published_at": "2026-12-11T05:30:00Z"
                  },
                  {
                    "draft": false,
                    "prerelease": true,
                    "html_url": "https://github.com/acme/agent-cli/releases/tag/v2.0.0-rc.1",
                    "tag_name": "v2.0.0-rc.1",
                    "name": "v2.0.0-rc.1",
                    "body": "Quick rc build.",
                    "author": { "login": "maintainer" },
                    "published_at": "2026-12-11T05:00:00Z"
                  },
                  {
                    "draft": false,
                    "prerelease": true,
                    "html_url": "https://github.com/acme/agent-cli/releases/tag/v2.0.0-rc.2",
                    "tag_name": "v2.0.0-rc.2",
                    "name": "v2.0.0-rc.2",
                    "body": "This is an Automated Canary package pushed by CI pipeline for validation purposes.",
                    "author": { "login": "ci-bot" },
                    "published_at": "2026-12-11T04:30:00Z"
                  },
                  {
                    "draft": false,
                    "prerelease": true,
                    "html_url": "https://github.com/acme/agent-cli/releases/tag/v2.0.0-beta.2",
                    "tag_name": "v2.0.0-beta.2",
                    "name": "v2.0.0-beta.2",
                    "body": "Internal testing build for staging validation only — not intended for general developers.",
                    "author": { "login": "ci-bot" },
                    "published_at": "2026-12-11T04:00:00Z"
                  },
                  {
                    "draft": false,
                    "prerelease": true,
                    "html_url": "https://github.com/acme/agent-cli/releases/tag/v2.0.0-rc.3",
                    "tag_name": "v2.0.0-rc.3",
                    "name": "v2.0.0 Release Candidate 3",
                    "body": "Adds sandboxed MCP tool execution, Worktree parallel sessions, and 35% lower token overhead in long coding loops.",
                    "author": { "login": "maintainer" },
                    "published_at": "2026-12-11T03:00:00Z"
                  },
                  {
                    "draft": false,
                    "prerelease": false,
                    "html_url": "https://github.com/acme/agent-cli/releases/tag/v1.8.0",
                    "tag_name": "v1.8.0",
                    "name": "v1.8.0",
                    "body": "Stable release with bug fixes.",
                    "author": { "login": "maintainer" },
                    "published_at": "2026-12-10T12:00:00Z"
                  }
                ]
                """;

        JsonNode root = objectMapper.readTree(releasesJson);
        GitHubUrlCanonicalizer.RepoRef ref = GitHubUrlCanonicalizer.extractRepoRef("acme/agent-cli").orElseThrow();

        List<CollectedSignal> signals = collector.parseReleases(root, ref, "harness", "official");

        assertThat(signals).hasSize(2);
        assertThat(signals).extracting(s -> s.metadata().get("release_tag"))
                .containsExactly("v2.0.0-rc.3", "v1.8.0");
        assertThat(signals.get(0).metadata()).containsEntry("prerelease", true);
        assertThat(signals.get(1).metadata()).containsEntry("prerelease", false);
    }

    @Test
    void detectsNoisyPrereleaseConditionsAccurately() {
        String substantiveBody = "Introduces structured MCP tool permissions, faster indexing, and deterministic eval harness support.";

        assertThat(GitHubReleaseCollector.isNoisyPrerelease(false, "v1.0.0-canary", "Canary", "")).isFalse();
        assertThat(GitHubReleaseCollector.isNoisyPrerelease(true, "v1.0.0-rc.1", "RC 1", substantiveBody)).isFalse();
        assertThat(GitHubReleaseCollector.isNoisyPrerelease(true, "v1.0.0-rc.1", "Nightly RC", substantiveBody)).isTrue();
        assertThat(GitHubReleaseCollector.isNoisyPrerelease(true, "v1.0.0-dev-99", "Dev", substantiveBody)).isTrue();
        assertThat(GitHubReleaseCollector.isNoisyPrerelease(true, "v1.0.0-rc.1", "RC 1", "Too short")).isTrue();
        assertThat(GitHubReleaseCollector.isNoisyPrerelease(
                true,
                "v1.0.0-rc.1",
                "RC 1",
                "Generated as an automated canary release from main branch commit abc1234567."
        )).isTrue();
        assertThat(GitHubReleaseCollector.isNoisyPrerelease(
                true,
                "v1.0.0-beta.1",
                "Beta 1",
                "This artifact is an internal testing build only and contains no user-facing changelog."
        )).isTrue();
    }
}
