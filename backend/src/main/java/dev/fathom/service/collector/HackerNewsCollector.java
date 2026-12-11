package dev.fathom.service.collector;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import dev.fathom.entity.SourceEntity;
import dev.fathom.service.github.GitHubUrlCanonicalizer;
import org.springframework.stereotype.Component;
import org.springframework.web.client.RestClient;
import org.springframework.web.util.UriComponentsBuilder;

import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.*;

@Component
public class HackerNewsCollector implements SignalCollector {

    private static final String ALGOLIA_BASE = "https://hn.algolia.com/api/v1/search_by_date";

    private final RestClient restClient;
    private final ObjectMapper objectMapper;

    public HackerNewsCollector(RestClient restClient, ObjectMapper objectMapper) {
        this.restClient = restClient;
        this.objectMapper = objectMapper;
    }

    @Override
    public boolean supports(String sourceType) {
        return "hn".equalsIgnoreCase(sourceType);
    }

    @Override
    public List<CollectedSignal> collect(SourceEntity source) {
        Map<String, Object> cfg = source.getConfigJson();
        String tags = String.valueOf(cfg.getOrDefault("tags", "story"));
        int minPoints = parseInt(cfg.get("minPoints"), 40);
        int hitsPerPage = parseInt(cfg.get("hitsPerPage"), 15);
        String defaultContentType = String.valueOf(cfg.getOrDefault("defaultContentType", "article"));
        String provenance = String.valueOf(cfg.getOrDefault("provenance", "community"));

        UriComponentsBuilder builder = UriComponentsBuilder.fromUriString(ALGOLIA_BASE)
                .queryParam("tags", tags)
                .queryParam("numericFilters", "points>=" + minPoints)
                .queryParam("hitsPerPage", Math.min(hitsPerPage, 30));

        if (source.getEndpoint() != null && !source.getEndpoint().isBlank()) {
            builder.queryParam("query", source.getEndpoint());
        }

        String rawJson = restClient.get()
                .uri(builder.build().encode().toUri())
                .retrieve()
                .body(String.class);

        return parseAlgoliaResponse(rawJson, defaultContentType, provenance);
    }

    public List<CollectedSignal> parseAlgoliaResponse(String rawJson, String defaultContentType, String provenance) {
        if (rawJson == null || rawJson.isBlank()) {
            return List.of();
        }
        try {
            JsonNode root = objectMapper.readTree(rawJson);
            JsonNode hits = root.path("hits");
            if (!hits.isArray()) {
                return List.of();
            }

            List<CollectedSignal> results = new ArrayList<>();
            for (JsonNode hit : hits) {
                String title = hit.path("title").asText("").trim();
                if (title.isBlank()) {
                    continue;
                }
                String objectId = hit.path("objectID").asText("");
                String url = hit.path("url").asText("").trim();
                if (url.isBlank() && !objectId.isBlank()) {
                    url = "https://news.ycombinator.com/item?id=" + objectId;
                }
                if (url.isBlank()) {
                    continue;
                }

                String canonicalUrl = GitHubUrlCanonicalizer.canonicalizeUrl(url);
                String author = hit.path("author").asText("hn");
                int points = hit.path("points").asInt(0);
                int comments = hit.path("num_comments").asInt(0);
                String storyText = hit.path("story_text").asText("");

                OffsetDateTime publishedAt = OffsetDateTime.now();
                long createdAtI = hit.path("created_at_i").asLong(0);
                if (createdAtI > 0) {
                    publishedAt = OffsetDateTime.ofInstant(Instant.ofEpochSecond(createdAtI), ZoneOffset.UTC);
                }

                Map<String, Object> meta = new LinkedHashMap<>();
                meta.put("hn_id", objectId);
                meta.put("hn_points", points);
                meta.put("hn_comments", comments);
                meta.put("hn_discussion_url", "https://news.ycombinator.com/item?id=" + objectId);

                String contentType = GitHubUrlCanonicalizer.extractRepoRef(canonicalUrl).isPresent()
                        ? inferRepoType(title, defaultContentType)
                        : defaultContentType;

                String summary = storyText.isBlank()
                        ? String.format("Hacker News signal (%d points, %d comments).", points, comments)
                        : storyText;

                results.add(new CollectedSignal(
                        canonicalUrl,
                        contentType,
                        provenance,
                        title,
                        author,
                        summary,
                        storyText,
                        meta,
                        publishedAt
                ));
            }
            return results;
        } catch (Exception e) {
            throw new IllegalStateException("Failed to parse HN Algolia JSON response", e);
        }
    }

    private String inferRepoType(String title, String fallback) {
        String lower = title.toLowerCase(Locale.ROOT);
        if (lower.contains("skill")) return "skill";
        if (lower.contains("harness") || lower.contains("mcp")) return "harness";
        if (lower.contains("agent")) return "agent";
        return "repo".equals(fallback) ? "repo" : "repo";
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
}
