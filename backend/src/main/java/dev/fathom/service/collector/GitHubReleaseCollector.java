package dev.fathom.service.collector;

import com.fasterxml.jackson.databind.JsonNode;
import dev.fathom.config.FathomProperties;
import dev.fathom.entity.SourceEntity;
import dev.fathom.service.github.GitHubUrlCanonicalizer;
import org.springframework.http.HttpHeaders;
import org.springframework.stereotype.Component;
import org.springframework.web.client.RestClient;

import java.time.OffsetDateTime;
import java.util.*;
import java.util.regex.Pattern;

@Component
public class GitHubReleaseCollector implements SignalCollector {

    private static final Pattern NOISY_PRERELEASE_PATTERN =
            Pattern.compile("canary|nightly|alpha|snapshot|dev-\\d+", Pattern.CASE_INSENSITIVE);
    private static final int MIN_PRERELEASE_BODY_LENGTH = 60;

    private final RestClient restClient;
    private final FathomProperties properties;

    public GitHubReleaseCollector(RestClient restClient, FathomProperties properties) {
        this.restClient = restClient;
        this.properties = properties;
    }

    @Override
    public boolean supports(String sourceType) {
        return "github_release".equalsIgnoreCase(sourceType);
    }

    @Override
    public List<CollectedSignal> collect(SourceEntity source) {
        Optional<GitHubUrlCanonicalizer.RepoRef> refOpt = GitHubUrlCanonicalizer.extractRepoRef(source.getEndpoint());
        if (refOpt.isEmpty()) {
            throw new IllegalArgumentException("Invalid GitHub repo coordinate for release source: " + source.getEndpoint());
        }
        GitHubUrlCanonicalizer.RepoRef ref = refOpt.get();
        Map<String, Object> cfg = source.getConfigJson();
        int perPage = parseInt(cfg.get("perPage"), 5);
        String defaultContentType = String.valueOf(cfg.getOrDefault("defaultContentType", "harness"));
        String provenance = String.valueOf(cfg.getOrDefault("provenance", "official"));

        String url = properties.getGithub().getApiBaseUrl()
                + "/repos/" + ref.owner() + "/" + ref.repo() + "/releases?per_page=" + Math.min(perPage, 10);

        RestClient.RequestHeadersSpec<?> req = restClient.get()
                .uri(url)
                .header(HttpHeaders.ACCEPT, "application/vnd.github+json")
                .header("X-GitHub-Api-Version", "2022-11-28");
        String token = properties.getGithub().getToken();
        if (token != null && !token.isBlank()) {
            req = req.header(HttpHeaders.AUTHORIZATION, "Bearer " + token.trim());
        }

        JsonNode releases = req.retrieve().body(JsonNode.class);
        return parseReleases(releases, ref, defaultContentType, provenance);
    }

    List<CollectedSignal> parseReleases(JsonNode releases,
                                        GitHubUrlCanonicalizer.RepoRef ref,
                                        String defaultContentType,
                                        String provenance) {
        if (releases == null || !releases.isArray()) {
            return List.of();
        }

        List<CollectedSignal> results = new ArrayList<>();
        for (JsonNode rel : releases) {
            if (rel.path("draft").asBoolean(false)) {
                continue;
            }
            String htmlUrl = rel.path("html_url").asText("");
            if (htmlUrl.isBlank()) {
                continue;
            }
            String tag = rel.path("tag_name").asText("");
            String name = rel.path("name").asText("");
            String body = rel.path("body").asText("");
            boolean prerelease = rel.path("prerelease").asBoolean(false);
            if (isNoisyPrerelease(prerelease, tag, name, body)) {
                continue;
            }
            String author = rel.path("author").path("login").asText(ref.owner());
            String title = ref.fullName() + " " + (name.isBlank() ? tag : name);

            Map<String, Object> meta = new LinkedHashMap<>();
            meta.put("repo_full_name", ref.fullName());
            meta.put("release_tag", tag);
            meta.put("prerelease", prerelease);

            OffsetDateTime publishedAt = parseTime(rel.path("published_at").asText(""));

            results.add(new CollectedSignal(
                    GitHubUrlCanonicalizer.canonicalizeUrl(htmlUrl),
                    defaultContentType,
                    provenance,
                    title,
                    author,
                    firstParagraph(body),
                    body,
                    meta,
                    publishedAt
            ));
        }
        return results;
    }

    static boolean isNoisyPrerelease(boolean prerelease, String tag, String title, String body) {
        if (!prerelease) {
            return false;
        }
        String safeTag = tag == null ? "" : tag;
        String safeTitle = title == null ? "" : title;
        if (NOISY_PRERELEASE_PATTERN.matcher(safeTag).find()
                || NOISY_PRERELEASE_PATTERN.matcher(safeTitle).find()) {
            return true;
        }
        String trimmedBody = body == null ? "" : body.trim();
        if (trimmedBody.length() < MIN_PRERELEASE_BODY_LENGTH) {
            return true;
        }
        String lowerBody = trimmedBody.toLowerCase(Locale.ROOT);
        return lowerBody.contains("automated canary") || lowerBody.contains("internal testing build");
    }

    private String firstParagraph(String body) {
        if (body == null || body.isBlank()) {
            return "Official release published on GitHub.";
        }
        String clean = body.replace("\r", "").trim();
        int idx = clean.indexOf("\n\n");
        String excerpt = idx > 0 ? clean.substring(0, idx) : clean;
        return excerpt.length() <= 300 ? excerpt : excerpt.substring(0, 297) + "...";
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
}
