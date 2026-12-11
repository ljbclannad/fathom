package dev.fathom.service.collector;

import com.fasterxml.jackson.databind.JsonNode;
import dev.fathom.config.FathomProperties;
import dev.fathom.entity.SourceEntity;
import dev.fathom.service.github.GitHubUrlCanonicalizer;
import org.springframework.http.HttpHeaders;
import org.springframework.stereotype.Component;
import org.springframework.web.client.RestClient;
import org.springframework.web.util.UriComponentsBuilder;

import java.time.OffsetDateTime;
import java.util.*;

@Component
public class GitHubSearchCollector implements SignalCollector {

    private final RestClient restClient;
    private final FathomProperties properties;

    public GitHubSearchCollector(RestClient restClient, FathomProperties properties) {
        this.restClient = restClient;
        this.properties = properties;
    }

    @Override
    public boolean supports(String sourceType) {
        return "github_search".equalsIgnoreCase(sourceType);
    }

    @Override
    public List<CollectedSignal> collect(SourceEntity source) {
        Map<String, Object> cfg = source.getConfigJson();
        String sort = String.valueOf(cfg.getOrDefault("sort", "updated"));
        int perPage = parseInt(cfg.get("perPage"), 10);
        String defaultContentType = String.valueOf(cfg.getOrDefault("defaultContentType", "repo"));
        String provenance = String.valueOf(cfg.getOrDefault("provenance", "github_radar"));

        String uri = UriComponentsBuilder.fromUriString(properties.getGithub().getApiBaseUrl() + "/search/repositories")
                .queryParam("q", source.getEndpoint())
                .queryParam("sort", sort)
                .queryParam("order", "desc")
                .queryParam("per_page", Math.min(perPage, 25))
                .build()
                .encode()
                .toUriString();

        RestClient.RequestHeadersSpec<?> req = restClient.get()
                .uri(uri)
                .header(HttpHeaders.ACCEPT, "application/vnd.github+json")
                .header("X-GitHub-Api-Version", "2022-11-28");
        String token = properties.getGithub().getToken();
        if (token != null && !token.isBlank()) {
            req = req.header(HttpHeaders.AUTHORIZATION, "Bearer " + token.trim());
        }

        JsonNode root = req.retrieve().body(JsonNode.class);
        if (root == null || !root.path("items").isArray()) {
            return List.of();
        }

        List<CollectedSignal> results = new ArrayList<>();
        for (JsonNode repo : root.path("items")) {
            String htmlUrl = repo.path("html_url").asText("");
            if (htmlUrl.isBlank()) {
                continue;
            }
            String canonicalUrl = GitHubUrlCanonicalizer.canonicalizeUrl(htmlUrl);
            String fullName = repo.path("full_name").asText(canonicalUrl);
            String description = repo.path("description").asText("");
            String author = repo.path("owner").path("login").asText("");

            Map<String, Object> meta = new LinkedHashMap<>();
            meta.put("repo_full_name", fullName);
            meta.put("stars", repo.path("stargazers_count").asInt(0));
            meta.put("forks", repo.path("forks_count").asInt(0));
            meta.put("language", repo.path("language").asText(""));
            if (!repo.path("license").isMissingNode() && !repo.path("license").isNull()) {
                meta.put("license", repo.path("license").path("spdx_id").asText(""));
            }
            List<String> topics = new ArrayList<>();
            if (repo.path("topics").isArray()) {
                for (JsonNode t : repo.path("topics")) {
                    topics.add(t.asText());
                }
            }
            meta.put("topics", topics);

            OffsetDateTime publishedAt = parseTime(repo.path("pushed_at").asText(""));
            String contentType = inferContentType(defaultContentType, fullName + " " + description, topics);

            results.add(new CollectedSignal(
                    canonicalUrl,
                    contentType,
                    provenance,
                    fullName + (description.isBlank() ? "" : " — " + truncate(description, 110)),
                    author,
                    description,
                    description,
                    meta,
                    publishedAt
            ));
        }
        return results;
    }

    private String inferContentType(String fallback, String text, List<String> topics) {
        String lower = (text + " " + String.join(" ", topics)).toLowerCase(Locale.ROOT);
        if (lower.contains("agent-skill") || lower.contains("skill.md") || lower.contains("skills")) {
            return "skill";
        }
        if (lower.contains("harness") || lower.contains("mcp-server") || lower.contains("mcp")) {
            return "harness";
        }
        if (lower.contains("coding-agent") || lower.contains("agent")) {
            return "agent";
        }
        return fallback;
    }

    private OffsetDateTime parseTime(String iso) {
        try {
            return iso == null || iso.isBlank() ? OffsetDateTime.now() : OffsetDateTime.parse(iso);
        } catch (Exception e) {
            return OffsetDateTime.now();
        }
    }

    private int parseInt(Object value, int fallback) {
        if (value instanceof Number n) {
            return n.intValue();
        }
        try {
            return value == null ? fallback : Integer.parseInt(String.valueOf(value));
        } catch (Exception e) {
            return fallback;
        }
    }

    private String truncate(String s, int max) {
        return s.length() <= max ? s : s.substring(0, max - 1) + "…";
    }
}
