package dev.fathom.service.collector;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import dev.fathom.entity.SourceEntity;
import dev.fathom.service.github.GitHubUrlCanonicalizer;
import org.springframework.stereotype.Component;
import org.springframework.web.client.RestClient;

import java.time.OffsetDateTime;
import java.util.*;

/**
 * Collects high-signal daily research papers from Hugging Face Daily Papers API
 * (https://huggingface.co/api/daily_papers), filtered by upvote threshold and sorted by traction.
 */
@Component
public class HfPapersCollector implements SignalCollector {

    public static final String DEFAULT_ENDPOINT = "https://huggingface.co/api/daily_papers";
    private static final String HF_PAPER_URL_PREFIX = "https://huggingface.co/papers/";
    private static final String ARXIV_URL_PREFIX = "https://arxiv.org/abs/";

    private final RestClient restClient;
    private final ObjectMapper objectMapper;

    public HfPapersCollector(RestClient restClient, ObjectMapper objectMapper) {
        this.restClient = restClient;
        this.objectMapper = objectMapper;
    }

    @Override
    public boolean supports(String sourceType) {
        return "hf_papers".equalsIgnoreCase(sourceType);
    }

    @Override
    public List<CollectedSignal> collect(SourceEntity source) {
        Map<String, Object> cfg = source.getConfigJson() != null ? source.getConfigJson() : Map.of();
        int minUpvotes = parseInt(cfg.get("minUpvotes"), 30);
        int maxItems = parseInt(cfg.get("maxItems"), 10);
        String defaultContentType = String.valueOf(cfg.getOrDefault("defaultContentType", "article"));
        String provenance = String.valueOf(cfg.getOrDefault("provenance", "community"));

        String endpoint = (source.getEndpoint() != null && !source.getEndpoint().isBlank())
                ? source.getEndpoint().trim()
                : DEFAULT_ENDPOINT;

        String rawJson = restClient.get()
                .uri(endpoint)
                .retrieve()
                .body(String.class);

        return parseDailyPapersResponse(rawJson, minUpvotes, maxItems, defaultContentType, provenance);
    }

    public List<CollectedSignal> parseDailyPapersResponse(String rawJson,
                                                          int minUpvotes,
                                                          int maxItems,
                                                          String defaultContentType,
                                                          String provenance) {
        if (rawJson == null || rawJson.isBlank()) {
            return List.of();
        }
        try {
            JsonNode root = objectMapper.readTree(rawJson);
            JsonNode arrayNode = root.isArray() ? root : root.path("papers");
            if (!arrayNode.isArray()) {
                return List.of();
            }

            List<RankedPaper> candidates = new ArrayList<>();
            Set<String> seenIds = new HashSet<>();

            for (JsonNode entry : arrayNode) {
                JsonNode paper = entry.has("paper") && entry.path("paper").isObject()
                        ? entry.path("paper")
                        : entry;

                String paperId = paper.path("id").asText("").trim();
                if (paperId.isBlank() || !seenIds.add(paperId)) {
                    continue;
                }

                String title = normalizeWhitespace(firstNonBlank(
                        paper.path("title").asText(""),
                        entry.path("title").asText("")
                ));
                if (title.isBlank()) {
                    continue;
                }

                int upvotes = paper.has("upvotes")
                        ? paper.path("upvotes").asInt(0)
                        : entry.path("upvotes").asInt(0);
                if (upvotes < minUpvotes) {
                    continue;
                }

                String summary = normalizeWhitespace(firstNonBlank(
                        paper.path("summary").asText(""),
                        entry.path("summary").asText(""),
                        paper.path("ai_summary").asText("")
                ));

                List<String> authors = extractAuthors(paper.path("authors"));
                String organization = extractOrganization(paper, entry);
                String authorDisplay = formatAuthorDisplay(authors, organization);

                OffsetDateTime publishedAt = parseTime(firstNonBlank(
                        paper.path("publishedAt").asText(""),
                        entry.path("publishedAt").asText(""),
                        paper.path("submittedOnDailyAt").asText("")
                ));

                String canonicalUrl = HF_PAPER_URL_PREFIX + paperId;
                String arxivUrl = ARXIV_URL_PREFIX + paperId;
                String rawGithubRepo = firstNonBlank(
                        paper.path("githubRepo").asText(""),
                        entry.path("githubRepo").asText("")
                );
                String githubRepo = rawGithubRepo.isBlank()
                        ? ""
                        : GitHubUrlCanonicalizer.canonicalizeUrl(rawGithubRepo);

                String projectPage = firstNonBlank(
                        paper.path("projectPage").asText(""),
                        entry.path("projectPage").asText("")
                );
                int numComments = entry.path("numComments").asInt(0);

                Map<String, Object> meta = new LinkedHashMap<>();
                meta.put("source_type", "hf_papers");
                meta.put("upvotes", upvotes);
                meta.put("arxivId", paperId);
                meta.put("arxivUrl", arxivUrl);
                if (!githubRepo.isBlank()) {
                    meta.put("githubRepo", githubRepo);
                }
                if (!authors.isEmpty()) {
                    meta.put("authors", authors);
                }
                if (!organization.isBlank()) {
                    meta.put("organization", organization);
                }
                if (numComments > 0) {
                    meta.put("numComments", numComments);
                }
                if (!projectPage.isBlank()) {
                    meta.put("projectPage", projectPage);
                }

                String rawSummary = summary.isBlank()
                        ? String.format("Hugging Face Daily Paper (%d upvotes, arXiv:%s).", upvotes, paperId)
                        : truncate(summary, 400);

                String rawContent = buildContentBody(summary, paperId, arxivUrl, githubRepo, authors, organization, upvotes);

                CollectedSignal signal = new CollectedSignal(
                        canonicalUrl,
                        defaultContentType,
                        provenance,
                        title,
                        authorDisplay,
                        rawSummary,
                        truncate(rawContent, 20_000),
                        meta,
                        publishedAt
                );
                candidates.add(new RankedPaper(upvotes, publishedAt, signal));
            }

            candidates.sort(Comparator
                    .comparingInt(RankedPaper::upvotes).reversed()
                    .thenComparing(RankedPaper::publishedAt, Comparator.reverseOrder()));

            int limit = maxItems > 0 ? Math.min(maxItems, candidates.size()) : candidates.size();
            List<CollectedSignal> results = new ArrayList<>(limit);
            for (int i = 0; i < limit; i++) {
                results.add(candidates.get(i).signal());
            }
            return results;
        } catch (Exception e) {
            throw new IllegalStateException("Failed to parse Hugging Face Daily Papers JSON response", e);
        }
    }

    private record RankedPaper(int upvotes, OffsetDateTime publishedAt, CollectedSignal signal) {}

    private List<String> extractAuthors(JsonNode authorsNode) {
        if (authorsNode == null || !authorsNode.isArray()) {
            return List.of();
        }
        List<String> authors = new ArrayList<>();
        for (JsonNode authorNode : authorsNode) {
            String name = authorNode.isTextual()
                    ? authorNode.asText("").trim()
                    : authorNode.path("name").asText("").trim();
            if (!name.isBlank()) {
                authors.add(name);
            }
        }
        return authors;
    }

    private String extractOrganization(JsonNode paper, JsonNode entry) {
        JsonNode org = paper.has("organization") && paper.path("organization").isObject()
                ? paper.path("organization")
                : entry.path("organization");
        if (org == null || !org.isObject()) {
            return "";
        }
        return firstNonBlank(org.path("fullname").asText(""), org.path("name").asText(""));
    }

    private String formatAuthorDisplay(List<String> authors, String organization) {
        if (!authors.isEmpty()) {
            int maxShown = 4;
            if (authors.size() <= maxShown) {
                return String.join(", ", authors);
            }
            return String.join(", ", authors.subList(0, maxShown)) + " et al.";
        }
        if (!organization.isBlank()) {
            return organization;
        }
        return "Hugging Face Papers";
    }

    private String buildContentBody(String summary,
                                    String paperId,
                                    String arxivUrl,
                                    String githubRepo,
                                    List<String> authors,
                                    String organization,
                                    int upvotes) {
        StringBuilder sb = new StringBuilder();
        if (!summary.isBlank()) {
            sb.append(summary).append("\n\n");
        }
        sb.append("- arXiv: ").append(paperId).append(" (").append(arxivUrl).append(")\n");
        sb.append("- Hugging Face Upvotes: ").append(upvotes).append("\n");
        if (!githubRepo.isBlank()) {
            sb.append("- GitHub Repository: ").append(githubRepo).append("\n");
        }
        if (!organization.isBlank()) {
            sb.append("- Organization: ").append(organization).append("\n");
        }
        if (!authors.isEmpty()) {
            sb.append("- Authors: ").append(String.join(", ", authors)).append("\n");
        }
        return sb.toString().trim();
    }

    private OffsetDateTime parseTime(String iso) {
        if (iso == null || iso.isBlank()) {
            return OffsetDateTime.now();
        }
        try {
            return OffsetDateTime.parse(iso.trim());
        } catch (Exception e) {
            return OffsetDateTime.now();
        }
    }

    private String normalizeWhitespace(String text) {
        if (text == null) return "";
        return text.replaceAll("\\s+", " ").trim();
    }

    private String firstNonBlank(String... values) {
        for (String v : values) {
            if (v != null && !v.isBlank()) {
                return v.trim();
            }
        }
        return "";
    }

    private String truncate(String s, int max) {
        if (s == null) return "";
        return s.length() <= max ? s : s.substring(0, max - 1) + "…";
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
