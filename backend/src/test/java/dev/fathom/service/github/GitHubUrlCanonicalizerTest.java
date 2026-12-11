package dev.fathom.service.github;

import org.junit.jupiter.api.Test;

import java.util.Optional;

import static org.assertj.core.api.Assertions.assertThat;

class GitHubUrlCanonicalizerTest {

    @Test
    void normalizesGitHubRepoUrls() {
        assertThat(GitHubUrlCanonicalizer.canonicalizeUrl("https://www.github.com/anthropics/skills.git/"))
                .isEqualTo("https://github.com/anthropics/skills");
        assertThat(GitHubUrlCanonicalizer.canonicalizeUrl("http://github.com/All-Hands-AI/OpenHands/tree/main/openhands"))
                .isEqualTo("https://github.com/All-Hands-AI/OpenHands");
    }

    @Test
    void preservesReleaseTagUrls() {
        assertThat(GitHubUrlCanonicalizer.canonicalizeUrl("https://github.com/anthropics/claude-code/releases/tag/v1.0.42/"))
                .isEqualTo("https://github.com/anthropics/claude-code/releases/tag/v1.0.42");
    }

    @Test
    void stripsTrackingQueryParamsOnArticles() {
        assertThat(GitHubUrlCanonicalizer.canonicalizeUrl("https://hamel.dev/blog/evals/?utm_source=hn&ref=frontpage&page=2"))
                .isEqualTo("https://hamel.dev/blog/evals?page=2");
    }

    @Test
    void rejectsNonRepoGitHubPaths() {
        Optional<GitHubUrlCanonicalizer.RepoRef> topic = GitHubUrlCanonicalizer.extractRepoRef("https://github.com/topics/agent-skills");
        assertThat(topic).isEmpty();

        Optional<GitHubUrlCanonicalizer.RepoRef> shorthand = GitHubUrlCanonicalizer.extractRepoRef("modelcontextprotocol/servers");
        assertThat(shorthand).isPresent();
        assertThat(shorthand.get().fullName()).isEqualTo("modelcontextprotocol/servers");
    }
}
