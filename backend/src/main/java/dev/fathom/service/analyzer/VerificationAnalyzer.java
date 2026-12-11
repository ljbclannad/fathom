package dev.fathom.service.analyzer;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import dev.fathom.config.FathomProperties;
import dev.fathom.entity.ItemAnalysisEntity;
import dev.fathom.entity.ItemEntity;
import dev.fathom.model.SecurityReport;
import dev.fathom.service.security.SkillSecurityScanner;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.stereotype.Service;
import org.springframework.web.client.RestClient;

import java.time.OffsetDateTime;
import java.util.*;

/**
 * Verification Analyzer:
 * 1) Runs deterministic Skill & Security rule checks first.
 * 2) When FATHOM_LLM_API_KEY is configured, calls any OpenAI-compatible /chat/completions endpoint
 *    for structured JSON verification output.
 * 3) Falls back seamlessly to a deterministic heuristic analyzer when no LLM API key is configured
 *    or when an upstream LLM error occurs.
 */
@Service
public class VerificationAnalyzer {

    private static final Logger log = LoggerFactory.getLogger(VerificationAnalyzer.class);

    private final FathomProperties properties;
    private final RestClient restClient;
    private final ObjectMapper objectMapper;
    private final SkillSecurityScanner securityScanner;

    public VerificationAnalyzer(FathomProperties properties,
                                RestClient restClient,
                                ObjectMapper objectMapper,
                                SkillSecurityScanner securityScanner) {
        this.properties = properties;
        this.restClient = restClient;
        this.objectMapper = objectMapper;
        this.securityScanner = securityScanner;
    }

    public ItemAnalysisEntity analyze(ItemEntity item) {
        Map<String, Object> meta = item.getMetadataJson() != null ? item.getMetadataJson() : Map.of();
        String skillMd = meta.get("skill_md_content") != null ? String.valueOf(meta.get("skill_md_content")) : null;
        boolean hasSkillMd = skillMd != null && !skillMd.isBlank()
                || hasDetectedFile(meta, "SKILL.md");

        SecurityReport securityReport = securityScanner.scan(skillMd, item.getRawContent(), hasSkillMd);

        if (properties.getLlm().isConfigured()) {
            try {
                return analyzeWithLlm(item, securityReport);
            } catch (Exception e) {
                log.warn("LLM verification failed for item {}, falling back to heuristic analyzer: {}",
                        item.getCanonicalUrl(), e.getMessage());
            }
        }
        return analyzeHeuristically(item, securityReport);
    }

    public ItemAnalysisEntity analyzeHeuristically(ItemEntity item, SecurityReport securityReport) {
        Map<String, Object> meta = item.getMetadataJson() != null ? item.getMetadataJson() : Map.of();
        int stars = toInt(meta.get("stars"));
        int hnPoints = toInt(meta.get("hn_points"));
        List<String> detectedFiles = toStringList(meta.get("detected_files"));

        int score = 58;
        if ("official".equalsIgnoreCase(item.getProvenance())) score += 16;
        else if ("engineering_blog".equalsIgnoreCase(item.getProvenance())) score += 14;
        else if ("github_radar".equalsIgnoreCase(item.getProvenance())) score += 6;

        if (stars >= 5000) score += 18;
        else if (stars >= 1000) score += 14;
        else if (stars >= 200) score += 9;
        else if (stars >= 50) score += 4;

        if (hnPoints >= 200) score += 16;
        else if (hnPoints >= 80) score += 10;
        else if (hnPoints >= 40) score += 5;

        if (securityReport.isHasSkillMd()) score += 5;
        if (detectedFiles.stream().anyMatch(f -> f.equalsIgnoreCase("AGENTS.md") || f.equalsIgnoreCase("mcp.json"))) {
            score += 4;
        }
        if (detectedFiles.stream().anyMatch(f -> f.toLowerCase(Locale.ROOT).contains("test"))) {
            score += 4;
        }

        if ("high".equalsIgnoreCase(securityReport.getRiskLevel())) {
            score -= 18;
        } else if ("medium".equalsIgnoreCase(securityReport.getRiskLevel())) {
            score -= 6;
        }

        score = Math.max(15, Math.min(97, score));

        String verdict;
        if ("high".equalsIgnoreCase(securityReport.getRiskLevel()) && score < 65) {
            verdict = "skip";
        } else if (score >= 78) {
            verdict = "must_read";
        } else if (score >= 55) {
            verdict = "skim";
        } else {
            verdict = "skip";
        }

        String oneLiner = buildOneLiner(item, stars, hnPoints, securityReport);
        List<String> highlights = buildHighlights(item, meta, stars, hnPoints, detectedFiles, securityReport);
        List<String> tags = inferTags(item, meta, securityReport);
        String fitScenarios = buildFitScenarios(item, securityReport);

        ItemAnalysisEntity analysis = new ItemAnalysisEntity();
        analysis.setItemId(item.getId());
        analysis.setOneLiner(oneLiner);
        analysis.setVerdict(verdict);
        analysis.setScore(score);
        analysis.setHighlightsJson(highlights);
        analysis.setFitScenarios(fitScenarios);
        analysis.setTagsJson(tags);
        analysis.setSecurityReportJson(securityReport);
        analysis.setModelName("heuristic-v1");
        analysis.setAnalyzedAt(OffsetDateTime.now());
        return analysis;
    }

    private ItemAnalysisEntity analyzeWithLlm(ItemEntity item, SecurityReport securityReport) throws Exception {
        String baseUrl = properties.getLlm().getBaseUrl().replaceAll("/+$", "");
        String endpoint = baseUrl + "/chat/completions";

        String prompt = buildPrompt(item, securityReport);
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("model", properties.getLlm().getModel());
        body.put("temperature", 0.2);
        body.put("response_format", Map.of("type", "json_object"));
        body.put("messages", List.of(
                Map.of("role", "system", "content",
                        "You are Fathom, a rigorous staff-engineer signal verification analyst. " +
                        "Evaluate technical depth, real-world engineering leverage, and security hygiene. " +
                        "Return ONLY valid JSON with keys: one_liner (string), verdict ('must_read'|'skim'|'skip'), " +
                        "score (int 0-100), highlights (array of 3-4 concise strings), fit_scenarios (string), tags (array of 3-5 lowercase tags)."),
                Map.of("role", "user", "content", prompt)
        ));

        JsonNode response = restClient.post()
                .uri(endpoint)
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + properties.getLlm().getApiKey().trim())
                .contentType(MediaType.APPLICATION_JSON)
                .body(body)
                .retrieve()
                .body(JsonNode.class);

        String content = response.path("choices").path(0).path("message").path("content").asText("");
        if (content.isBlank()) {
            throw new IllegalStateException("Empty LLM completion content");
        }
        String cleanJson = stripCodeFences(content);
        JsonNode parsed = objectMapper.readTree(cleanJson);

        ItemAnalysisEntity analysis = new ItemAnalysisEntity();
        analysis.setItemId(item.getId());
        analysis.setOneLiner(parsed.path("one_liner").asText(item.getTitle()));
        String rawVerdict = parsed.path("verdict").asText("skim").toLowerCase(Locale.ROOT);
        if (!Set.of("must_read", "skim", "skip").contains(rawVerdict)) {
            rawVerdict = "skim";
        }
        analysis.setVerdict(rawVerdict);
        int score = Math.max(0, Math.min(100, parsed.path("score").asInt(65)));
        analysis.setScore(score);

        List<String> highlights = new ArrayList<>();
        if (parsed.path("highlights").isArray()) {
            for (JsonNode h : parsed.path("highlights")) {
                if (!h.asText().isBlank()) highlights.add(h.asText());
            }
        }
        if (highlights.isEmpty()) {
            highlights.add(analysis.getOneLiner());
        }
        analysis.setHighlightsJson(highlights);
        analysis.setFitScenarios(parsed.path("fit_scenarios").asText("Useful for engineers evaluating tooling and patterns in this domain."));

        List<String> tags = new ArrayList<>();
        if (parsed.path("tags").isArray()) {
            for (JsonNode t : parsed.path("tags")) {
                if (!t.asText().isBlank()) tags.add(t.asText().toLowerCase(Locale.ROOT));
            }
        }
        analysis.setTagsJson(tags);
        analysis.setSecurityReportJson(securityReport);
        analysis.setModelName(properties.getLlm().getModel());
        analysis.setAnalyzedAt(OffsetDateTime.now());
        return analysis;
    }

    private String buildPrompt(ItemEntity item, SecurityReport securityReport) {
        String excerpt = item.getRawContent() != null ? item.getRawContent() : item.getRawSummary();
        if (excerpt != null && excerpt.length() > 4500) {
            excerpt = excerpt.substring(0, 4500);
        }
        return """
                Title: %s
                URL: %s
                Content Type: %s
                Provenance: %s
                Author: %s
                Metadata: %s
                Deterministic Security Scan: risk_level=%s, has_skill_md=%s, findings=%d
                Summary: %s
                Content Excerpt:
                %s
                """.formatted(
                item.getTitle(),
                item.getCanonicalUrl(),
                item.getContentType(),
                item.getProvenance(),
                item.getAuthor(),
                item.getMetadataJson(),
                securityReport.getRiskLevel(),
                securityReport.isHasSkillMd(),
                securityReport.getFindings().size(),
                item.getRawSummary(),
                excerpt == null ? "" : excerpt
        );
    }

    private String buildOneLiner(ItemEntity item, int stars, int hnPoints, SecurityReport securityReport) {
        if (item.getRawSummary() != null && !item.getRawSummary().isBlank()) {
            String summary = item.getRawSummary().replaceAll("\\s+", " ").trim();
            if (summary.length() > 165) {
                summary = summary.substring(0, 162) + "...";
            }
            return summary;
        }
        if (stars > 0) {
            return String.format("%s (%d GitHub stars) — %s signal with %s security risk.",
                    item.getTitle(), stars, item.getContentType(), securityReport.getRiskLevel());
        }
        if (hnPoints > 0) {
            return String.format("%s (%d HN points) — community-validated developer signal.", item.getTitle(), hnPoints);
        }
        return item.getTitle() + " — captured for engineering verification.";
    }

    private List<String> buildHighlights(ItemEntity item,
                                         Map<String, Object> meta,
                                         int stars,
                                         int hnPoints,
                                         List<String> detectedFiles,
                                         SecurityReport securityReport) {
        List<String> highlights = new ArrayList<>();
        highlights.add("Provenance classified as " + item.getProvenance() + " (" + item.getContentType() + ").");
        if (stars > 0) {
            String lang = String.valueOf(meta.getOrDefault("language", "multi-language"));
            highlights.add(String.format("GitHub traction: %,d stars%s.",
                    stars, lang.isBlank() ? "" : " · Primary language: " + lang));
        }
        if (hnPoints > 0) {
            highlights.add(String.format("Community traction: %d Hacker News points (%d comments).",
                    hnPoints, toInt(meta.get("hn_comments"))));
        }
        if (!detectedFiles.isEmpty()) {
            highlights.add("Key repository artifacts detected: " + String.join(", ", detectedFiles) + ".");
        }
        if (!securityReport.getFindings().isEmpty()) {
            highlights.add("Security scanner flagged " + securityReport.getFindings().size()
                    + " rule match(es) — highest risk: " + securityReport.getRiskLevel() + ".");
        } else if (securityReport.isHasSkillMd()) {
            highlights.add("SKILL.md inspected with zero risky shell/exfiltration rule matches.");
        }
        return highlights;
    }

    private List<String> inferTags(ItemEntity item, Map<String, Object> meta, SecurityReport securityReport) {
        LinkedHashSet<String> tags = new LinkedHashSet<>();
        if (item.getContentType() != null) tags.add(item.getContentType().toLowerCase(Locale.ROOT));
        String corpus = ((item.getTitle() == null ? "" : item.getTitle()) + " "
                + (item.getRawSummary() == null ? "" : item.getRawSummary())).toLowerCase(Locale.ROOT);
        if (corpus.contains("mcp")) tags.add("mcp");
        if (corpus.contains("skill")) tags.add("agent-skills");
        if (corpus.contains("harness")) tags.add("harness");
        if (corpus.contains("eval")) tags.add("evals");
        if (corpus.contains("agent")) tags.add("ai-agents");
        if (corpus.contains("rag") || corpus.contains("pgvector")) tags.add("retrieval");
        if (corpus.contains("show hn")) tags.add("show-hn");
        if (securityReport.isHasSkillMd()) tags.add("skill-md");
        String lang = String.valueOf(meta.getOrDefault("language", "")).toLowerCase(Locale.ROOT).trim();
        if (!lang.isBlank() && !lang.equals("null")) tags.add(lang);
        return new ArrayList<>(tags).subList(0, Math.min(tags.size(), 5));
    }

    private String buildFitScenarios(ItemEntity item, SecurityReport securityReport) {
        if ("high".equalsIgnoreCase(securityReport.getRiskLevel())) {
            return "Inspect in an isolated sandbox first — automated security rules flagged potentially dangerous commands or prompt-injection patterns.";
        }
        return switch (item.getContentType() == null ? "article" : item.getContentType().toLowerCase(Locale.ROOT)) {
            case "skill" -> "Teams adopting portable Agent Skills (SKILL.md) who want auditable tool instructions before enabling them in coding agents.";
            case "harness" -> "Engineers designing agent runtimes, MCP tool servers, sandboxes, or reliable multi-step execution harnesses.";
            case "agent" -> "Developers evaluating autonomous coding agents, workflow orchestration loops, and human-in-the-loop ergonomics.";
            case "repo" -> "Builders studying clean OSS system architecture, developer UX, or self-hostable infrastructure patterns.";
            default -> "Engineers staying sharp on production LLM engineering, evals, context design, and practical AI architecture.";
        };
    }

    private boolean hasDetectedFile(Map<String, Object> meta, String target) {
        return toStringList(meta.get("detected_files")).stream()
                .anyMatch(f -> f.equalsIgnoreCase(target) || f.toLowerCase(Locale.ROOT).endsWith("/" + target.toLowerCase(Locale.ROOT)));
    }

    private List<String> toStringList(Object value) {
        if (value instanceof Collection<?> col) {
            return col.stream().map(String::valueOf).toList();
        }
        return List.of();
    }

    private int toInt(Object value) {
        if (value instanceof Number n) return n.intValue();
        try {
            return value == null ? 0 : Integer.parseInt(String.valueOf(value));
        } catch (Exception e) {
            return 0;
        }
    }

    private String stripCodeFences(String text) {
        String trimmed = text.trim();
        if (trimmed.startsWith("```")) {
            int firstNewline = trimmed.indexOf('\n');
            if (firstNewline > 0) {
                trimmed = trimmed.substring(firstNewline + 1);
            }
            if (trimmed.endsWith("```")) {
                trimmed = trimmed.substring(0, trimmed.length() - 3);
            }
        }
        return trimmed.trim();
    }
}
