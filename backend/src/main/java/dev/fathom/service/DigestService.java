package dev.fathom.service;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.fasterxml.jackson.databind.JsonNode;
import dev.fathom.config.FathomProperties;
import dev.fathom.dto.ApiDtos.DailyDigestDto;
import dev.fathom.entity.DailyDigestEntity;
import dev.fathom.entity.ItemAnalysisEntity;
import dev.fathom.entity.ItemEntity;
import dev.fathom.entity.SourceEntity;
import dev.fathom.mapper.DailyDigestMapper;
import dev.fathom.mapper.ItemAnalysisMapper;
import dev.fathom.mapper.ItemMapper;
import dev.fathom.mapper.SourceMapper;
import dev.fathom.model.SecurityReport;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.web.client.RestClient;

import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.util.*;
import java.util.function.Function;
import java.util.stream.Collectors;

/**
 * Generates daily Markdown digests (LLM-synthesized when configured, deterministic Markdown fallback otherwise),
 * persists them in daily_digests, and optionally pushes them to enabled webhooks.
 */
@Service
public class DigestService {

    private static final Logger log = LoggerFactory.getLogger(DigestService.class);
    public static final int MAX_DIGEST_LLM_SUMMARY_CHARS = 220;
    private static final int MAX_DIGEST_LLM_TITLE_CHARS = 160;

    public record DigestCandidate(
            ItemEntity item,
            SourceEntity source,
            ItemAnalysisEntity analysis,
            String packCode,
            int score,
            String verdict,
            OffsetDateTime effectiveTime
    ) {}

    private final FathomProperties properties;
    private final DailyDigestMapper dailyDigestMapper;
    private final ItemMapper itemMapper;
    private final ItemAnalysisMapper analysisMapper;
    private final SourceMapper sourceMapper;
    private final WebhookService webhookService;
    private final RestClient restClient;

    public DigestService(FathomProperties properties,
                         DailyDigestMapper dailyDigestMapper,
                         ItemMapper itemMapper,
                         ItemAnalysisMapper analysisMapper,
                         SourceMapper sourceMapper,
                         WebhookService webhookService,
                         RestClient restClient) {
        this.properties = properties;
        this.dailyDigestMapper = dailyDigestMapper;
        this.itemMapper = itemMapper;
        this.analysisMapper = analysisMapper;
        this.sourceMapper = sourceMapper;
        this.webhookService = webhookService;
        this.restClient = restClient;
    }

    @Scheduled(cron = "${fathom.digest.cron:0 0 8 * * *}")
    public void scheduledDailyDigest() {
        if (!properties.getDigest().isEnabled()) {
            return;
        }
        log.info("Running scheduled daily digest generation (hours={}, autoPush={})",
                properties.getDigest().getHours(), properties.getDigest().isAutoPush());
        try {
            generateDigest(properties.getDigest().getHours(), properties.getDigest().isAutoPush());
        } catch (Exception e) {
            log.warn("Scheduled daily digest failed: {}", e.getMessage());
        }
    }

    public List<DailyDigestDto> listDigests(int limit) {
        int max = limit <= 0 ? 30 : Math.min(limit, 100);
        List<DailyDigestEntity> rows = dailyDigestMapper.selectList(
                new LambdaQueryWrapper<DailyDigestEntity>()
                        .orderByDesc(DailyDigestEntity::getDigestDate)
                        .orderByDesc(DailyDigestEntity::getCreatedAt)
        );
        return rows.stream()
                .limit(max)
                .map(DailyDigestDto::from)
                .toList();
    }

    public DailyDigestDto generateDigest(Integer hoursParam, Boolean pushParam) {
        int hours = (hoursParam == null || hoursParam <= 0) ? 24 : Math.min(hoursParam, 720);
        boolean push = Boolean.TRUE.equals(pushParam);

        List<DigestCandidate> candidates = selectRecentCandidates(hours);
        DailyDigestEntity entity = buildDigestEntity(LocalDate.now(), hours, candidates, true);
        dailyDigestMapper.insert(entity);

        if (push) {
            int pushedCount = webhookService.pushDigestToEnabledWebhooks(entity);
            if (pushedCount > 0) {
                entity.setPushedAt(OffsetDateTime.now());
                dailyDigestMapper.updateById(entity);
            }
        }

        return DailyDigestDto.from(entity);
    }

    public void seedSampleDigestIfEmpty() {
        Long count = dailyDigestMapper.selectCount(null);
        if (count != null && count > 0) {
            return;
        }
        List<DigestCandidate> candidates = selectRecentCandidates(72);
        DailyDigestEntity sample = buildDigestEntity(LocalDate.now(), 24, candidates, false);
        dailyDigestMapper.insert(sample);
        log.info("Seeded 1 sample daily digest for /digest.");
    }

    public DailyDigestEntity buildDigestEntity(LocalDate digestDate,
                                               int hours,
                                               List<DigestCandidate> candidates,
                                               boolean allowLlm) {
        List<DigestCandidate> ordered = candidates.stream()
                .sorted(Comparator.comparingInt(DigestCandidate::score).reversed()
                        .thenComparing(DigestCandidate::effectiveTime, Comparator.nullsLast(Comparator.reverseOrder())))
                .toList();

        int itemCount = ordered.size();
        int mustReadCount = (int) ordered.stream()
                .filter(c -> "must_read".equalsIgnoreCase(c.verdict()))
                .count();

        List<DigestCandidate> topSlice = ordered.stream().limit(10).toList();
        List<Map<String, Object>> topItemsJson = topSlice.stream()
                .map(this::toTopItemMap)
                .toList();

        String title = "Fathom Daily Signal Digest — " + digestDate;
        String markdown = null;
        if (allowLlm && properties.getLlm().isConfigured() && !topSlice.isEmpty()) {
            try {
                markdown = generateMarkdownWithLlm(digestDate, hours, itemCount, mustReadCount, topSlice);
            } catch (Exception e) {
                log.warn("LLM digest generation failed, falling back to deterministic Markdown: {}", e.getMessage());
            }
        }
        if (markdown == null || markdown.isBlank()) {
            markdown = buildDeterministicMarkdown(digestDate, hours, itemCount, mustReadCount, topSlice);
        }

        DailyDigestEntity entity = new DailyDigestEntity();
        entity.setDigestDate(digestDate);
        entity.setTitle(title);
        entity.setSummaryMarkdown(markdown);
        entity.setItemCount(itemCount);
        entity.setMustReadCount(mustReadCount);
        entity.setTopItemsJson(new ArrayList<>(topItemsJson));
        entity.setCreatedAt(OffsetDateTime.now());
        return entity;
    }

    public String buildDeterministicMarkdown(LocalDate digestDate,
                                             int hours,
                                             int totalCount,
                                             int mustReadCount,
                                             List<DigestCandidate> topCandidates) {
        StringBuilder md = new StringBuilder();
        md.append("# Fathom Daily Signal Digest — ").append(digestDate).append("\n\n");
        md.append("> Window: Last **").append(hours).append("h** | Signals Captured: **").append(totalCount)
                .append("** | Must-Read: **").append(mustReadCount).append("**\n\n");

        if (topCandidates == null || topCandidates.isEmpty()) {
            md.append("No new developer signals were captured in the last ").append(hours)
                    .append(" hours. Run a source fetch or expand the digest time window.\n");
            return md.toString();
        }

        List<DigestCandidate> mustReads = topCandidates.stream()
                .filter(c -> "must_read".equalsIgnoreCase(c.verdict()))
                .toList();
        List<DigestCandidate> notable = topCandidates.stream()
                .filter(c -> !"must_read".equalsIgnoreCase(c.verdict()) && !"skip".equalsIgnoreCase(c.verdict()))
                .toList();
        List<DigestCandidate> securityAlerts = topCandidates.stream()
                .filter(c -> {
                    SecurityReport sr = c.analysis() != null ? c.analysis().getSecurityReportJson() : null;
                    return sr != null && ("high".equalsIgnoreCase(sr.getRiskLevel()) || "medium".equalsIgnoreCase(sr.getRiskLevel()));
                })
                .toList();

        if (!mustReads.isEmpty()) {
            md.append("## Must-Read Signals\n\n");
            int rank = 1;
            for (DigestCandidate c : mustReads) {
                appendCandidateEntry(md, rank++, c);
            }
        }

        if (!notable.isEmpty()) {
            md.append("## Worth Skimming\n\n");
            int rank = 1;
            for (DigestCandidate c : notable) {
                appendCandidateEntry(md, rank++, c);
            }
        }

        if (!securityAlerts.isEmpty()) {
            md.append("## Security & Hygiene Alerts\n\n");
            for (DigestCandidate c : securityAlerts) {
                SecurityReport sr = c.analysis().getSecurityReportJson();
                md.append("- **").append(c.item().getTitle()).append("** (`")
                        .append(sr.getRiskLevel()).append("` risk, ")
                        .append(sr.getFindings().size()).append(" finding(s)) — ")
                        .append(c.item().getCanonicalUrl()).append("\n");
            }
            md.append("\n");
        }

        // Pack distribution footer
        Map<String, Long> byPack = topCandidates.stream()
                .collect(Collectors.groupingBy(DigestCandidate::packCode, LinkedHashMap::new, Collectors.counting()));
        md.append("## Signal Breakdown\n\n");
        for (Map.Entry<String, Long> e : byPack.entrySet()) {
            md.append("- `").append(e.getKey()).append("`: ").append(e.getValue()).append(" top item(s)\n");
        }

        return md.toString();
    }

    private void appendCandidateEntry(StringBuilder md, int rank, DigestCandidate c) {
        String sourceName = c.source() != null ? c.source().getName() : "Manual Ingest";
        md.append(rank).append(". **[")
                .append(c.item().getTitle())
                .append("](").append(c.item().getCanonicalUrl()).append(")** ")
                .append("— Score `").append(c.score()).append("/100` · `").append(c.packCode()).append("` · ")
                .append(sourceName).append("\n");

        String oneLiner = c.analysis() != null && c.analysis().getOneLiner() != null && !c.analysis().getOneLiner().isBlank()
                ? c.analysis().getOneLiner()
                : (c.item().getRawSummary() != null ? c.item().getRawSummary() : "");
        if (!oneLiner.isBlank()) {
            md.append("   - ").append(oneLiner.trim()).append("\n");
        }
        if (c.analysis() != null && c.analysis().getHighlightsJson() != null && !c.analysis().getHighlightsJson().isEmpty()) {
            md.append("   - Key takeaway: ").append(c.analysis().getHighlightsJson().get(0)).append("\n");
        }
        md.append("\n");
    }

    private List<DigestCandidate> selectRecentCandidates(int hours) {
        OffsetDateTime cutoff = OffsetDateTime.now().minusHours(hours);
        List<ItemEntity> allItems = itemMapper.selectList(
                new LambdaQueryWrapper<ItemEntity>()
                        .orderByDesc(ItemEntity::getPublishedAt)
                        .orderByDesc(ItemEntity::getFetchedAt)
        );
        if (allItems.isEmpty()) {
            return List.of();
        }

        Map<Long, SourceEntity> sourcesById = sourceMapper.selectList(null).stream()
                .collect(Collectors.toMap(SourceEntity::getId, Function.identity(), (a, b) -> a));
        Map<Long, ItemAnalysisEntity> analysesByItemId = analysisMapper.selectList(null).stream()
                .collect(Collectors.toMap(ItemAnalysisEntity::getItemId, Function.identity(), (a, b) -> a));

        List<DigestCandidate> selected = new ArrayList<>();
        for (ItemEntity item : allItems) {
            OffsetDateTime effectiveTime = item.getPublishedAt() != null ? item.getPublishedAt() : item.getFetchedAt();
            if (effectiveTime != null && effectiveTime.isBefore(cutoff)) {
                continue;
            }
            SourceEntity source = item.getSourceId() != null ? sourcesById.get(item.getSourceId()) : null;
            ItemAnalysisEntity analysis = analysesByItemId.get(item.getId());
            String packCode = source != null && source.getPackCode() != null
                    ? source.getPackCode()
                    : String.valueOf(item.getMetadataJson().getOrDefault("pack_code", "ai_agent"));
            int score = analysis != null && analysis.getScore() != null ? analysis.getScore() : 50;
            String verdict = analysis != null && analysis.getVerdict() != null ? analysis.getVerdict() : "skim";
            selected.add(new DigestCandidate(item, source, analysis, packCode, score, verdict, effectiveTime));
        }
        return selected;
    }

    private static String truncateConcise(String value, int maxChars) {
        if (value == null || value.isBlank()) {
            return "";
        }
        String collapsed = value.replaceAll("\\s+", " ").trim();
        if (collapsed.length() <= maxChars) {
            return collapsed;
        }
        return collapsed.substring(0, Math.max(1, maxChars - 1)) + "…";
    }

    String buildDigestLlmUserPrompt(LocalDate digestDate,
                                    int hours,
                                    int itemCount,
                                    int mustReadCount,
                                    List<DigestCandidate> topSlice) {
        boolean zh = properties.getAnalysisLanguage() == null
                || properties.getAnalysisLanguage().isBlank()
                || properties.getAnalysisLanguage().trim().toLowerCase(Locale.ROOT).startsWith("zh");
        StringBuilder context = new StringBuilder();
        context.append("Digest Date: ").append(digestDate)
                .append(", Window: ").append(hours)
                .append("h, Total Items: ").append(itemCount)
                .append(", Must-Read Count: ").append(mustReadCount).append("\n\n");

        for (DigestCandidate c : topSlice) {
            String title = c.item().getTitle();
            String summary = c.item().getRawSummary();
            if (c.analysis() != null) {
                if (zh && c.analysis().getTitleZh() != null && !c.analysis().getTitleZh().isBlank()) {
                    title = c.analysis().getTitleZh();
                } else if (!zh && c.analysis().getTitleEn() != null && !c.analysis().getTitleEn().isBlank()) {
                    title = c.analysis().getTitleEn();
                }
                if (zh && c.analysis().getSummaryZh() != null && !c.analysis().getSummaryZh().isBlank()) {
                    summary = c.analysis().getSummaryZh();
                } else if (!zh && c.analysis().getSummaryEn() != null && !c.analysis().getSummaryEn().isBlank()) {
                    summary = c.analysis().getSummaryEn();
                } else if (c.analysis().getOneLiner() != null && !c.analysis().getOneLiner().isBlank()) {
                    summary = c.analysis().getOneLiner();
                }
            }
            context.append("- Title: ").append(truncateConcise(title, MAX_DIGEST_LLM_TITLE_CHARS)).append("\n");
            context.append("  URL: ").append(c.item().getCanonicalUrl()).append("\n");
            context.append("  Pack: ").append(c.packCode())
                    .append(" | Verdict: ").append(c.verdict())
                    .append(" | Score: ").append(c.score()).append("\n");
            String conciseSummary = truncateConcise(summary, MAX_DIGEST_LLM_SUMMARY_CHARS);
            if (!conciseSummary.isEmpty()) {
                context.append("  Summary: ").append(conciseSummary).append("\n");
            }
        }
        return context.toString();
    }

    private String generateMarkdownWithLlm(LocalDate digestDate,
                                           int hours,
                                           int itemCount,
                                           int mustReadCount,
                                           List<DigestCandidate> topSlice) {
        String baseUrl = properties.getLlm().getBaseUrl().replaceAll("/+$", "");
        String endpoint = baseUrl + "/chat/completions";

        String userPrompt = buildDigestLlmUserPrompt(digestDate, hours, itemCount, mustReadCount, topSlice);

        Map<String, Object> body = new LinkedHashMap<>();
        body.put("model", properties.getLlm().getModel());
        body.put("temperature", 0.3);
        body.put("messages", List.of(
                Map.of("role", "system", "content", buildDigestSystemPrompt()),
                Map.of("role", "user", "content", userPrompt)
        ));

        JsonNode response = restClient.post()
                .uri(endpoint)
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + properties.getLlm().getApiKey().trim())
                .contentType(MediaType.APPLICATION_JSON)
                .body(body)
                .retrieve()
                .body(JsonNode.class);

        String content = response != null ? response.path("choices").path(0).path("message").path("content").asText("") : "";
        return content.trim();
    }

    String buildDigestSystemPrompt() {
        return buildDigestSystemPrompt(properties.getAnalysisLanguage());
    }

    String buildDigestSystemPrompt(String analysisLanguage) {
        String normalizedLang = (analysisLanguage == null || analysisLanguage.isBlank())
                ? "zh-CN"
                : analysisLanguage.trim();
        if (normalizedLang.toLowerCase(Locale.ROOT).startsWith("zh")) {
            return "You are Fathom, an engineering signal curator. Write a crisp, scannable Markdown daily digest " +
                    "in natural technical Simplified Chinese (简体中文) for staff engineers covering the provided signals. " +
                    "Preserve original English technical nouns, identifiers, and proper names verbatim " +
                    "(e.g., SKILL.md, MCP, Worktree, FlashMLA, framework/model/library names). " +
                    "Group into 必读精选 (Must-Read Highlights), 值得速览 (Notable Signals), and 关键趋势 (Key Themes). " +
                    "Include markdown links to each item's URL and keep every bullet concrete.";
        }
        if (normalizedLang.toLowerCase(Locale.ROOT).startsWith("en")) {
            return "You are Fathom, an engineering signal curator. Write a crisp, scannable Markdown daily digest " +
                    "in concise technical English for staff engineers covering the provided signals. " +
                    "Group into Must-Read Highlights, Notable Signals, and Key Themes. " +
                    "Include markdown links to each item's URL and keep every bullet concrete.";
        }
        return "You are Fathom, an engineering signal curator. Write a crisp, scannable Markdown daily digest " +
                "in natural technical " + normalizedLang + " for staff engineers covering the provided signals, " +
                "preserving original English technical nouns and framework/model names. " +
                "Group into Must-Read Highlights, Notable Signals, and Key Themes. " +
                "Include markdown links to each item's URL and keep every bullet concrete.";
    }

    private Map<String, Object> toTopItemMap(DigestCandidate c) {
        Map<String, Object> map = new LinkedHashMap<>();
        map.put("itemId", c.item().getId());
        map.put("title", c.item().getTitle());
        map.put("canonicalUrl", c.item().getCanonicalUrl());
        map.put("url", c.item().getCanonicalUrl());
        map.put("packCode", c.packCode());
        map.put("sourceName", c.source() != null ? c.source().getName() : "Manual Ingest");
        map.put("verdict", c.verdict());
        map.put("score", c.score());
        map.put("oneLiner", c.analysis() != null && c.analysis().getOneLiner() != null
                ? c.analysis().getOneLiner()
                : (c.item().getRawSummary() != null ? c.item().getRawSummary() : ""));
        map.put("publishedAt", c.effectiveTime() != null ? c.effectiveTime().toString() : null);
        return map;
    }
}
