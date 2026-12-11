package dev.fathom.service.github;

import com.fasterxml.jackson.databind.JsonNode;
import dev.fathom.config.FathomProperties;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpHeaders;
import org.springframework.stereotype.Service;
import org.springframework.web.client.RestClient;

import java.nio.charset.StandardCharsets;
import java.util.*;

/**
 * Inspects GitHub repositories for hard metadata (stars, forks, language, license),
 * README content, and key agent/engineering files (SKILL.md, AGENTS.md, mcp.json, Dockerfile, tests).
 */
@Service
public class GitHubInspector {

    private static final Logger log = LoggerFactory.getLogger(GitHubInspector.class);

    private static final List<String> KEY_FILE_TARGETS = List.of(
            "SKILL.md", "AGENTS.md", "CLAUDE.md", "mcp.json", ".mcp.json", "Dockerfile", "docker-compose.yml"
    );

    private final RestClient restClient;
    private final FathomProperties properties;

    public GitHubInspector(RestClient restClient, FathomProperties properties) {
        this.restClient = restClient;
        this.properties = properties;
    }

    public Optional<GitHubInspectionResult> inspectRepoUrl(String url) {
        Optional<GitHubUrlCanonicalizer.RepoRef> refOpt = GitHubUrlCanonicalizer.extractRepoRef(url);
        if (refOpt.isEmpty()) {
            return Optional.empty();
        }
        return inspectRepo(refOpt.get());
    }

    public Optional<GitHubInspectionResult> inspectRepo(GitHubUrlCanonicalizer.RepoRef ref) {
        String apiBase = properties.getGithub().getApiBaseUrl();
        try {
            JsonNode repoNode = getJson(apiBase + "/repos/" + ref.owner() + "/" + ref.repo());
            if (repoNode == null || repoNode.isMissingNode()) {
                return Optional.empty();
            }

            Map<String, Object> metadata = new LinkedHashMap<>();
            metadata.put("repo_full_name", repoNode.path("full_name").asText(ref.fullName()));
            metadata.put("stars", repoNode.path("stargazers_count").asInt(0));
            metadata.put("forks", repoNode.path("forks_count").asInt(0));
            metadata.put("open_issues", repoNode.path("open_issues_count").asInt(0));
            metadata.put("language", repoNode.path("language").asText(""));
            metadata.put("default_branch", repoNode.path("default_branch").asText("main"));
            if (!repoNode.path("license").isMissingNode() && !repoNode.path("license").isNull()) {
                metadata.put("license", repoNode.path("license").path("spdx_id").asText(""));
            }
            List<String> topics = new ArrayList<>();
            if (repoNode.path("topics").isArray()) {
                for (JsonNode t : repoNode.path("topics")) {
                    topics.add(t.asText());
                }
            }
            metadata.put("topics", topics);

            // Inspect root directory contents for key files & test presence
            List<String> detectedFiles = new ArrayList<>();
            String skillMdPath = null;
            JsonNode contents = getJson(apiBase + "/repos/" + ref.owner() + "/" + ref.repo() + "/contents");
            if (contents != null && contents.isArray()) {
                for (JsonNode entry : contents) {
                    String name = entry.path("name").asText("");
                    String lower = name.toLowerCase(Locale.ROOT);
                    for (String target : KEY_FILE_TARGETS) {
                        if (name.equalsIgnoreCase(target)) {
                            detectedFiles.add(name);
                            if (name.equalsIgnoreCase("SKILL.md")) {
                                skillMdPath = entry.path("path").asText("SKILL.md");
                            }
                        }
                    }
                    if (lower.equals("test") || lower.equals("tests") || lower.equals("__tests__") || lower.equals("spec")) {
                        detectedFiles.add(name + "/");
                    }
                    if (lower.equals("skills") && "dir".equals(entry.path("type").asText())) {
                        detectedFiles.add("skills/");
                    }
                }
            }

            // If no root SKILL.md, check skills/ subdirectory shallowly for a SKILL.md
            if (skillMdPath == null && detectedFiles.contains("skills/")) {
                skillMdPath = findSkillMdInSkillsDir(apiBase, ref);
                if (skillMdPath != null && !detectedFiles.contains("SKILL.md")) {
                    detectedFiles.add(skillMdPath);
                }
            }

            metadata.put("detected_files", detectedFiles);

            String readme = fetchReadme(apiBase, ref);
            String skillMdContent = skillMdPath != null ? fetchFileContent(apiBase, ref, skillMdPath) : null;
            if (skillMdContent != null && !skillMdContent.isBlank()) {
                metadata.put("skill_md_path", skillMdPath);
                metadata.put("skill_md_content", truncate(skillMdContent, 16_000));
            }

            String description = repoNode.path("description").asText("");
            String ownerLogin = repoNode.path("owner").path("login").asText(ref.owner());
            String pushedAt = repoNode.path("pushed_at").asText("");
            if (!pushedAt.isBlank()) {
                metadata.put("pushed_at", pushedAt);
            }

            return Optional.of(new GitHubInspectionResult(
                    ref.fullName(),
                    ownerLogin,
                    description,
                    truncate(readme, 24_000),
                    skillMdContent != null ? truncate(skillMdContent, 16_000) : null,
                    detectedFiles,
                    metadata
            ));
        } catch (Exception e) {
            log.debug("GitHub inspection skipped for {}: {}", ref.fullName(), e.getMessage());
            return Optional.empty();
        }
    }

    private String findSkillMdInSkillsDir(String apiBase, GitHubUrlCanonicalizer.RepoRef ref) {
        try {
            JsonNode dir = getJson(apiBase + "/repos/" + ref.owner() + "/" + ref.repo() + "/contents/skills");
            if (dir != null && dir.isArray()) {
                int checked = 0;
                for (JsonNode child : dir) {
                    if ("file".equals(child.path("type").asText()) && "SKILL.md".equalsIgnoreCase(child.path("name").asText())) {
                        return child.path("path").asText();
                    }
                    if ("dir".equals(child.path("type").asText()) && checked < 3) {
                        checked++;
                        JsonNode sub = getJson(apiBase + "/repos/" + ref.owner() + "/" + ref.repo() + "/contents/" + child.path("path").asText());
                        if (sub != null && sub.isArray()) {
                            for (JsonNode subFile : sub) {
                                if ("SKILL.md".equalsIgnoreCase(subFile.path("name").asText())) {
                                    return subFile.path("path").asText();
                                }
                            }
                        }
                    }
                }
            }
        } catch (Exception ignored) {
        }
        return null;
    }

    private String fetchReadme(String apiBase, GitHubUrlCanonicalizer.RepoRef ref) {
        try {
            JsonNode node = getJson(apiBase + "/repos/" + ref.owner() + "/" + ref.repo() + "/readme");
            return decodeBase64Content(node);
        } catch (Exception e) {
            return "";
        }
    }

    private String fetchFileContent(String apiBase, GitHubUrlCanonicalizer.RepoRef ref, String path) {
        try {
            JsonNode node = getJson(apiBase + "/repos/" + ref.owner() + "/" + ref.repo() + "/contents/" + path);
            return decodeBase64Content(node);
        } catch (Exception e) {
            return null;
        }
    }

    private String decodeBase64Content(JsonNode node) {
        if (node == null || node.path("content").isMissingNode()) {
            return "";
        }
        String raw = node.path("content").asText("").replaceAll("\\s+", "");
        if (raw.isEmpty()) {
            return "";
        }
        try {
            return new String(Base64.getDecoder().decode(raw), StandardCharsets.UTF_8);
        } catch (IllegalArgumentException e) {
            return "";
        }
    }

    private JsonNode getJson(String url) {
        RestClient.RequestHeadersSpec<?> req = restClient.get()
                .uri(url)
                .header(HttpHeaders.ACCEPT, "application/vnd.github+json")
                .header("X-GitHub-Api-Version", "2022-11-28");
        String token = properties.getGithub().getToken();
        if (token != null && !token.isBlank()) {
            req = req.header(HttpHeaders.AUTHORIZATION, "Bearer " + token.trim());
        }
        return req.retrieve().body(JsonNode.class);
    }

    private String truncate(String s, int maxChars) {
        if (s == null) {
            return "";
        }
        return s.length() <= maxChars ? s : s.substring(0, maxChars);
    }

    public record GitHubInspectionResult(
            String fullName,
            String author,
            String description,
            String readme,
            String skillMdContent,
            List<String> detectedFiles,
            Map<String, Object> metadata
    ) {}
}
