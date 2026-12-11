package dev.fathom.service;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.fasterxml.jackson.databind.JsonNode;
import dev.fathom.config.FathomProperties;
import dev.fathom.dto.ApiDtos.AskItemResponse;
import dev.fathom.entity.ItemAnalysisEntity;
import dev.fathom.entity.ItemEntity;
import dev.fathom.mapper.ItemAnalysisMapper;
import dev.fathom.mapper.ItemMapper;
import dev.fathom.model.SecurityReport;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.stereotype.Service;
import org.springframework.web.client.RestClient;

import java.util.*;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Lightweight grounded Q&A over a captured article, release note, or repository README.
 * Uses OpenAI-compatible /chat/completions when configured, or a deterministic extractive fallback otherwise.
 */
@Service
public class ItemQaService {

    private static final Logger log = LoggerFactory.getLogger(ItemQaService.class);

    public static final String FALLBACK_MODEL_NAME = "extractive-fallback-v1";

    private static final Pattern WORD_PATTERN = Pattern.compile("[a-zA-Z0-9_\\-]{2,}|[\\u4e00-\\u9fff]{2,}");

    private static final Set<String> STOP_WORDS = Set.of(
            "the", "and", "for", "with", "that", "this", "from", "what", "when", "where", "which",
            "how", "why", "does", "do", "is", "are", "was", "were", "can", "could", "should",
            "would", "about", "into", "your", "their", "have", "has", "had", "not", "but", "you",
            "its", "it", "in", "on", "of", "to", "as", "at", "by", "or", "an", "be", "we", "they"
    );

    private final FathomProperties properties;
    private final ItemMapper itemMapper;
    private final ItemAnalysisMapper analysisMapper;
    private final RestClient restClient;

    public ItemQaService(FathomProperties properties,
                         ItemMapper itemMapper,
                         ItemAnalysisMapper analysisMapper,
                         RestClient restClient) {
        this.properties = properties;
        this.itemMapper = itemMapper;
        this.analysisMapper = analysisMapper;
        this.restClient = restClient;
    }

    public Optional<AskItemResponse> askItem(Long itemId, String question) {
        if (question == null || question.isBlank()) {
            throw new IllegalArgumentException("Question must not be blank");
        }
        ItemEntity item = itemMapper.selectById(itemId);
        if (item == null) {
            return Optional.empty();
        }
        ItemAnalysisEntity analysis = analysisMapper.selectOne(
                new LambdaQueryWrapper<ItemAnalysisEntity>().eq(ItemAnalysisEntity::getItemId, itemId)
        );
        return Optional.of(answer(item, analysis, question.trim()));
    }

    public AskItemResponse answer(ItemEntity item, ItemAnalysisEntity analysis, String question) {
        if (properties.getLlm().isConfigured()) {
            try {
                String llmAnswer = callLlm(item, analysis, question);
                if (llmAnswer != null && !llmAnswer.isBlank()) {
                    return new AskItemResponse(llmAnswer.trim(), properties.getLlm().getModel());
                }
            } catch (Exception e) {
                log.warn("LLM Q&A failed for item {}, falling back to extractive Q&A: {}",
                        item.getId(), e.getMessage());
            }
        }
        return new AskItemResponse(buildExtractiveFallbackAnswer(item, analysis, question), FALLBACK_MODEL_NAME);
    }

    public String buildExtractiveFallbackAnswer(ItemEntity item, ItemAnalysisEntity analysis, String question) {
        String lowerQuestion = question.toLowerCase(Locale.ROOT);
        Set<String> keywords = extractKeywords(lowerQuestion);

        boolean asksSecurity = containsAny(lowerQuestion, "security", "risk", "safe", "audit", "danger", "injection", "安全", "风险");
        boolean asksFit = containsAny(lowerQuestion, "fit", "scenario", "use case", "who", "when", "适用", "场景");
        boolean asksSummary = containsAny(lowerQuestion, "summary", "tldr", "overview", "about", "what is", "总结", "概述");

        List<ScoredPassage> candidates = new ArrayList<>();
        Set<String> seenText = new HashSet<>();

        if (analysis != null) {
            if (analysis.getOneLiner() != null && !analysis.getOneLiner().isBlank()) {
                addCandidate(candidates, seenText, "Verification Summary", analysis.getOneLiner(), keywords, asksSummary ? 4 : 1);
            }
            if (analysis.getHighlightsJson() != null) {
                for (String h : analysis.getHighlightsJson()) {
                    addCandidate(candidates, seenText, "Verified Highlight", h, keywords, 1);
                }
            }
            if (analysis.getFitScenarios() != null && !analysis.getFitScenarios().isBlank()) {
                addCandidate(candidates, seenText, "Fit Scenarios", analysis.getFitScenarios(), keywords, asksFit ? 5 : 1);
            }
            SecurityReport sr = analysis.getSecurityReportJson();
            if (sr != null) {
                String secSummary = "Security scan risk level: " + sr.getRiskLevel()
                        + " (SKILL.md present: " + sr.isHasSkillMd() + ", findings: " + sr.getFindings().size() + ").";
                addCandidate(candidates, seenText, "Security Scan", secSummary, keywords, asksSecurity ? 6 : 0);
                for (SecurityReport.SecurityFinding f : sr.getFindings()) {
                    String findingText = "[" + f.getSeverity() + "] " + f.getTitle() + " — " + f.getRecommendation();
                    addCandidate(candidates, seenText, "Security Finding", findingText, keywords, asksSecurity ? 6 : 0);
                }
            }
        }

        if (item.getRawSummary() != null && !item.getRawSummary().isBlank()) {
            addCandidate(candidates, seenText, "Summary", item.getRawSummary(), keywords, asksSummary ? 3 : 1);
        }

        if (item.getRawContent() != null && !item.getRawContent().isBlank()) {
            for (String segment : splitIntoPassages(item.getRawContent())) {
                addCandidate(candidates, seenText, "Content Excerpt", segment, keywords, 0);
            }
        }

        Object skillMd = item.getMetadataJson() != null ? item.getMetadataJson().get("skill_md_content") : null;
        if (skillMd != null && !String.valueOf(skillMd).isBlank()) {
            for (String segment : splitIntoPassages(String.valueOf(skillMd))) {
                addCandidate(candidates, seenText, "SKILL.md Excerpt", segment, keywords, 0);
            }
        }

        candidates.sort(Comparator.comparingInt(ScoredPassage::score).reversed());

        List<ScoredPassage> topMatches = candidates.stream()
                .filter(p -> p.score() > 0)
                .limit(4)
                .toList();

        if (topMatches.isEmpty()) {
            topMatches = candidates.stream().limit(3).toList();
        }

        StringBuilder sb = new StringBuilder();
        sb.append("**Grounded Answer for:** ").append(item.getTitle()).append("\n\n");
        if (analysis != null) {
            sb.append("- **Verdict:** `").append(analysis.getVerdict())
                    .append("` (Score ").append(analysis.getScore()).append("/100)\n");
        }
        if (topMatches.isEmpty()) {
            sb.append("\nNo stored content excerpts were available to match your question directly. ")
                    .append("Inspect the original source at ").append(item.getCanonicalUrl()).append(".\n");
        } else {
            sb.append("\n### Most Relevant Excerpts\n");
            for (ScoredPassage match : topMatches) {
                sb.append("- **").append(match.label()).append(":** ").append(match.text()).append("\n");
            }
        }
        sb.append("\n_Generated via deterministic extractive fallback (configure `FATHOM_LLM_API_KEY` for generative LLM Q&A)._");
        return sb.toString();
    }

    private String callLlm(ItemEntity item, ItemAnalysisEntity analysis, String question) {
        String baseUrl = properties.getLlm().getBaseUrl().replaceAll("/+$", "");
        String endpoint = baseUrl + "/chat/completions";

        StringBuilder context = new StringBuilder();
        context.append("Title: ").append(item.getTitle()).append("\n");
        context.append("URL: ").append(item.getCanonicalUrl()).append("\n");
        context.append("Type: ").append(item.getContentType())
                .append(" | Provenance: ").append(item.getProvenance())
                .append(" | Author: ").append(item.getAuthor()).append("\n");
        if (analysis != null) {
            context.append("Verdict: ").append(analysis.getVerdict())
                    .append(" (Score: ").append(analysis.getScore()).append("/100)\n");
            context.append("One-liner: ").append(analysis.getOneLiner()).append("\n");
            if (analysis.getHighlightsJson() != null && !analysis.getHighlightsJson().isEmpty()) {
                context.append("Highlights: ").append(String.join(" | ", analysis.getHighlightsJson())).append("\n");
            }
            if (analysis.getFitScenarios() != null) {
                context.append("Fit Scenarios: ").append(analysis.getFitScenarios()).append("\n");
            }
            if (analysis.getSecurityReportJson() != null) {
                context.append("Security Risk: ").append(analysis.getSecurityReportJson().getRiskLevel())
                        .append(" (findings: ").append(analysis.getSecurityReportJson().getFindings().size()).append(")\n");
            }
        }
        if (item.getRawSummary() != null && !item.getRawSummary().isBlank()) {
            context.append("\nSummary:\n").append(item.getRawSummary()).append("\n");
        }
        if (item.getRawContent() != null && !item.getRawContent().isBlank()) {
            String content = item.getRawContent().length() > 7500
                    ? item.getRawContent().substring(0, 7500)
                    : item.getRawContent();
            context.append("\nContent / README:\n").append(content).append("\n");
        }

        Map<String, Object> body = new LinkedHashMap<>();
        body.put("model", properties.getLlm().getModel());
        body.put("temperature", 0.2);
        body.put("messages", List.of(
                Map.of("role", "system", "content",
                        "You are Fathom, a concise staff-engineer reading assistant. Answer the user's question strictly " +
                        "using the provided article/README and analysis context. Quote concrete details and say clearly " +
                        "if the context does not contain the answer."),
                Map.of("role", "user", "content",
                        "Context:\n" + context + "\n\nQuestion:\n" + question)
        ));

        JsonNode response = restClient.post()
                .uri(endpoint)
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + properties.getLlm().getApiKey().trim())
                .contentType(MediaType.APPLICATION_JSON)
                .body(body)
                .retrieve()
                .body(JsonNode.class);

        return response != null ? response.path("choices").path(0).path("message").path("content").asText("") : "";
    }

    private record ScoredPassage(String label, String text, int score) {}

    private void addCandidate(List<ScoredPassage> out,
                              Set<String> seenText,
                              String label,
                              String rawText,
                              Set<String> keywords,
                              int baseBoost) {
        if (rawText == null) return;
        String clean = rawText.replaceAll("\\s+", " ").trim();
        if (clean.length() < 8 || !seenText.add(clean.toLowerCase(Locale.ROOT))) {
            return;
        }
        String lower = clean.toLowerCase(Locale.ROOT);
        int score = baseBoost;
        for (String kw : keywords) {
            if (lower.contains(kw)) {
                score += 3;
            }
        }
        out.add(new ScoredPassage(label, truncate(clean, 360), score));
    }

    private List<String> splitIntoPassages(String text) {
        List<String> passages = new ArrayList<>();
        String[] blocks = text.split("\\r?\\n+");
        for (String block : blocks) {
            String trimmed = block.replaceAll("^#+\\s*", "").replaceAll("^[-*]\\s*", "").trim();
            if (trimmed.length() < 12 || trimmed.startsWith("```") || trimmed.equals("---")) {
                continue;
            }
            if (trimmed.length() <= 360) {
                passages.add(trimmed);
            } else {
                for (String sentence : trimmed.split("(?<=[.!?。！？])\\s+")) {
                    String s = sentence.trim();
                    if (s.length() >= 12) {
                        passages.add(s);
                    }
                }
            }
        }
        return passages;
    }

    private Set<String> extractKeywords(String lowerQuestion) {
        Set<String> keywords = new LinkedHashSet<>();
        Matcher matcher = WORD_PATTERN.matcher(lowerQuestion);
        while (matcher.find()) {
            String token = matcher.group();
            if (!STOP_WORDS.contains(token)) {
                keywords.add(token);
            }
        }
        return keywords;
    }

    private boolean containsAny(String text, String... needles) {
        for (String n : needles) {
            if (text.contains(n)) return true;
        }
        return false;
    }

    private String truncate(String s, int max) {
        if (s == null) return "";
        return s.length() <= max ? s : s.substring(0, max - 1) + "…";
    }
}
