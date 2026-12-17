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

import java.net.URI;
import java.time.OffsetDateTime;
import java.util.*;
import java.util.regex.Pattern;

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

    private static final int FRONTIER_MODEL_LAUNCH_MIN_SCORE = 86;
    private static final int BENCHMARK_REVIEW_MIN_SCORE = 80;
    private static final int NICHE_DOMAIN_SCORE_THRESHOLD = 72;
    private static final int NICHE_DOMAIN_SCORE_CAP = 70;
    private static final int SKIP_MAX_SCORE = 54;

    public static final int MAX_LLM_RAW_CONTENT_CHARS = 3000;
    public static final int LLM_RAW_CONTENT_HEAD_CHARS = 2400;
    public static final int LLM_RAW_CONTENT_TAIL_CHARS = 600;
    public static final int MAX_LLM_SKILL_MD_CHARS = 1500;
    public static final int MAX_LLM_RAW_SUMMARY_CHARS = 800;
    private static final int MAX_LLM_METADATA_STRING_CHARS = 500;
    private static final String PROMPT_TRUNCATION_SEPARATOR = "\n...[truncated]...\n";

    private static final Pattern HTML_COMMENT_PATTERN = Pattern.compile("<!--[\\s\\S]*?-->");
    private static final Pattern NON_CONTENT_HTML_BLOCK_PATTERN = Pattern.compile(
            "<(script|style|svg)\\b[^>]*>[\\s\\S]*?</\\1>",
            Pattern.CASE_INSENSITIVE
    );
    private static final Pattern LINKED_BADGE_PATTERN = Pattern.compile(
            "\\[!\\[[^\\]]*\\]\\([^)]*\\)\\]\\([^)]*\\)"
    );
    private static final Pattern BLOCK_HTML_TAG_PATTERN = Pattern.compile(
            "</?(?:p|div|br|tr|li|h[1-6]|section|article|header|footer|table|thead|tbody|blockquote|pre|hr)\\b[^>]*>",
            Pattern.CASE_INSENSITIVE
    );
    private static final Pattern HORIZONTAL_WHITESPACE_PATTERN = Pattern.compile("[ \\t]{2,}");
    private static final Pattern EXCESS_NEWLINES_PATTERN = Pattern.compile("\\n{3,}");

    private static final Pattern OFFICIAL_LAB_NAME_PATTERN = Pattern.compile(
            "\\b(?:openai|anthropic|deepmind|gemini|deepseek|qwen|hugging\\s*face)\\b",
            Pattern.CASE_INSENSITIVE
    );
    private static final Pattern TECHNICAL_ESSAY_NAME_PATTERN = Pattern.compile(
            "\\b(?:simon\\s*willison|lil'log|lilian\\s*weng|chip\\s*huyen|latent\\s*space)\\b",
            Pattern.CASE_INSENSITIVE
    );
    private static final Pattern NUMERIC_STRING_PATTERN = Pattern.compile("^-?\\d+(?:\\.\\d+)?$");

    public record ScoreSubscores(
            int technicalDepth,
            int practicalUtility,
            int audienceBreadth,
            int sourceAuthority
    ) {
    }

    public record CalibratedScoreResult(
            int score,
            String verdict,
            int tractionBonus,
            boolean usedSubscores
    ) {
    }

    private static final List<String> TECHNICAL_SIGNAL_MARKERS = List.of(
            "technical report", "system card", "model card", "architecture", "benchmark",
            "evals", "evaluation", "postmortem", "harness", "agent", "skill.md", "agent skill",
            "mcp", "sandbox", "context engineering", "inference", "kernel", "quantization",
            "fine-tuning", "reinforcement learning", "rlhf", "reasoning", "world model",
            "open weights", "open-weights", "arxiv", "ablation", "latency", "throughput",
            "compiler", "migrating", "tool use", "memory", "transformer", "moe", "mixture-of-experts",
            "terminal-bench", "swe-bench", "artificial analysis", "cost per task", "cost-per-task",
            "api speed", "tokens per second", "token cost"
    );

    private static final List<String> NAMED_BENCHMARK_MARKERS = List.of(
            "terminal-bench", "swe-bench", "artificial analysis", "livebench",
            "arc-agi", "gpqa", "humaneval", "aider polyglot"
    );

    private static final List<String> STRONG_EVAL_MARKERS = List.of(
            "terminal-bench", "swe-bench", "artificial analysis", "cost per task", "cost-per-task",
            "api speed", "benchmark", "evals", "tokens per second", "tokens/sec", "tok/s",
            "livebench", "arc-agi", "gpqa", "humaneval"
    );

    private static final List<String> SUPPORTING_EVAL_MARKERS = List.of(
            "tokens", "token cost", "per million", "latency", "throughput",
            "evaluation", "speed increase", "cost comparison", "context window", "reasoning effort"
    );

    private static final List<String> FRONTIER_GITHUB_ORG_PREFIXES = List.of(
            "/openai/", "/anthropics/", "/google-deepmind/", "/deepseek-ai/", "/qwenlm/", "/meta-llama/"
    );

    private static final List<String> PROTECTED_CORE_DEV_GITHUB_ORG_PREFIXES = List.of(
            "/leanprover/", "/modelcontextprotocol/", "/rust-lang/", "/golang/",
            "/python/", "/llvm/", "/nodejs/", "/astral-sh/", "/oven-sh/", "/denoland/"
    );

    private static final List<String> NICHE_DOMAIN_STRONG_MARKERS = List.of(
            "mexican-law", "mexican law",
            "eu-law", "eu law",
            "computational-law", "computational law",
            "federal & state law", "federal and state law",
            "federal statutes", "state statutes",
            "reglamentos", "scjn invalidations",
            "tax-code", "tax code",
            "penal code", "civil code", "criminal code",
            "municipal code", "municipal budget",
            "electoral data", "electoral roll",
            "legal corpus", "law corpus", "statutory corpus",
            "constitutional law"
    );

    private static final List<Pattern> NICHE_DOMAIN_TERM_PATTERNS = List.of(
            Pattern.compile("\\blegal-tech\\b|\\blegaltech\\b", Pattern.CASE_INSENSITIVE),
            Pattern.compile("\\bstatutes?\\b|\\bstatutory\\b", Pattern.CASE_INSENSITIVE),
            Pattern.compile("\\blegislation\\b|\\blegislative\\b", Pattern.CASE_INSENSITIVE),
            Pattern.compile("\\bparliament(?:ary)?\\b", Pattern.CASE_INSENSITIVE),
            Pattern.compile("\\bmunicipal(?:it(?:y|ies))?\\b", Pattern.CASE_INSENSITIVE),
            Pattern.compile("\\belectoral\\b", Pattern.CASE_INSENSITIVE),
            Pattern.compile("\\bconstitutional\\b", Pattern.CASE_INSENSITIVE),
            Pattern.compile("\\bjurisdiction(?:al|s)?\\b", Pattern.CASE_INSENSITIVE),
            Pattern.compile("\\bordinances?\\b|\\bbylaws?\\b", Pattern.CASE_INSENSITIVE),
            Pattern.compile("\\b(?:federal|state|national|local|mexican|spanish|french|german|japanese|chinese|indian|brazilian|uk|us|eu)\\s+(?:&\\s+state\\s+)?laws?\\b", Pattern.CASE_INSENSITIVE)
    );

    private static final Pattern CORPORATE_PR_TITLE_PATTERN = Pattern.compile(
            "\\bhow\\b.*\\band\\s+(?:openai|anthropic|google|deepmind|meta|deepseek|qwen)\\b"
                    + "|\\bpartners?\\s+with\\b"
                    + "|\\bpartnerships?\\b"
                    + "|\\bacquires?\\b"
                    + "|\\bacquisition\\b"
                    + "|\\bboard\\b"
                    + "|\\bpolicy\\b(?!\\s+(?:gradient|optimization|learning|iteration|network|search|distillation))"
                    + "|\\bfunding\\b"
                    + "|\\bhiring\\b"
                    + "|\\bcareers?\\b"
                    + "|\\bautomotive\\b"
                    + "|\\bretail\\b"
                    + "|\\benterprise\\s+case\\s+study\\b"
                    + "|\\bcustomer\\s+story\\b"
                    + "|\\bcase\\s+study\\b"
                    + "|\\binvesting\\s+in\\b"
                    + "|\\bhonoring\\b"
                    + "|\\bcelebrating\\b"
                    + "|\\bsponsor(?:ing|ship)?\\b"
                    + "|\\bphilanthrop\\w*\\b"
                    + "|\\bnonprofit\\b"
                    + "|\\bsummit\\b"
                    + "|\\bfireside\\s+chat\\b"
                    + "|\\bpress\\s+release\\b"
                    + "|\\bwebinar\\b"
                    + "|\\baward\\b"
                    + "|\\bnew\\s+office\\b",
            Pattern.CASE_INSENSITIVE
    );

    private static final Pattern LAUNCH_VERB_PATTERN = Pattern.compile(
            "\\b(?:introducing|announcing|releasing|launching|unveiling|meet)\\b",
            Pattern.CASE_INSENSITIVE
    );

    private static final Pattern FRONTIER_MODEL_PATTERN = Pattern.compile(
            "\\b(?:gpt[0-9a-z.-]*|claude|gemini|deepseek[0-9a-z.-]*|qwen[0-9a-z.-]*|llama[0-9a-z.-]*|codex|o[1-9](?:-[a-z0-9.]+)?)\\b",
            Pattern.CASE_INSENSITIVE
    );

    private static final Pattern FLAGSHIP_ARTIFACT_PATTERN = Pattern.compile(
            "\\b(?:flagship\\s+model|system\\s+card|technical\\s+report|model\\s+card)\\b",
            Pattern.CASE_INSENSITIVE
    );

    private static final List<String> PR_FLUFF_MARKERS = List.of(
            "investing in", "honoring", "celebrating", "partners with", "partnership with",
            "announces partnership", "strategic partnership", "sponsoring", "sponsorship",
            "demo day", "summit", "conference recap", "expanding our office", "new office",
            "joins our board", "board of directors", "human rights", "philanthropy", "nonprofit",
            "climate and nature", "fireside chat", "press release", "customer story",
            "case study", "pricing plan", "enterprise plan", "subscription plan", "try your", "webinar",
            "award", "welcomes our new"
    );

    private static final Set<String> GENERIC_SECTION_HEADINGS = Set.of(
            "overview", "introduction", "readme", "abstract", "summary",
            "table of contents", "installation", "getting started", "quick start",
            "quickstart", "license", "changelog", "contributing", "usage", "features"
    );

    private static final Pattern CODE_FENCE_PATTERN = Pattern.compile("```[\\s\\S]*?```");
    private static final Pattern MD_IMAGE_PATTERN = Pattern.compile("!\\[[^\\]]*\\]\\([^)]*\\)");
    private static final Pattern MD_LINK_PATTERN = Pattern.compile("\\[([^\\]]+)\\]\\([^)]*\\)");
    private static final Pattern HTML_TAG_PATTERN = Pattern.compile("<[^>]+>");
    private static final Pattern LEADING_MD_PREFIX = Pattern.compile("^\\s*(?:#{1,6}\\s+|>+\\s*|[-*+]\\s+)");
    private static final Pattern TABLE_DIVIDER_PATTERN = Pattern.compile("^[\\s|:\\-=*_]+$");
    private static final Pattern PURE_URL_PATTERN = Pattern.compile("^https?://\\S+$", Pattern.CASE_INSENSITIVE);
    private static final Pattern SENTENCE_SPLIT_PATTERN = Pattern.compile("(?<=[.!?])\\s+|(?<=[。！？])");
    private static final Pattern NORMALIZE_COMPARE_PATTERN = Pattern.compile("[^\\p{L}\\p{N}]+");
    private static final Pattern CJK_PATTERN = Pattern.compile("[\\u4e00-\\u9fff]");
    private static final int MAX_BILINGUAL_HIGHLIGHTS = 3;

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
        int upvotes = toInt(meta.get("upvotes"));
        String githubRepo = meta.get("githubRepo") != null ? String.valueOf(meta.get("githubRepo")).trim() : "";
        List<String> detectedFiles = toStringList(meta.get("detected_files"));

        String signalCorpus = buildSignalCorpus(item);
        int technicalMatches = countDistinctMatches(signalCorpus, TECHNICAL_SIGNAL_MARKERS);
        int prFluffMatches = countDistinctMatches(signalCorpus, PR_FLUFF_MARKERS);
        boolean hasPaperSignal = upvotes > 0 || meta.containsKey("arxivId");
        boolean highRisk = "high".equalsIgnoreCase(securityReport.getRiskLevel());
        boolean frontierLaunch = isFrontierModelLaunch(item.getTitle(), item.getCanonicalUrl(), item.getProvenance());
        boolean benchmarkReview = !frontierLaunch && isHandsOnBenchmarkReview(
                item.getTitle(), item.getRawSummary(), item.getRawContent(), item.getCanonicalUrl(), item.getProvenance()
        );
        boolean corporatePrTitle = !frontierLaunch && isCorporatePrOrCustomerTitle(item.getTitle());
        int effectivePrFluffMatches = prFluffMatches + (corporatePrTitle ? 1 : 0);
        boolean isLikelyPrFluff = !frontierLaunch && !benchmarkReview
                && effectivePrFluffMatches > 0
                && (technicalMatches == 0 || (corporatePrTitle && technicalMatches <= 1))
                && stars < 50 && upvotes < 15;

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

        if (upvotes >= 100) score += 22;
        else if (upvotes >= 50) score += 16;
        else if (upvotes >= 30) score += 12;
        else if (upvotes >= 10) score += 6;

        if (hasPaperSignal && !githubRepo.isBlank()) {
            score += 4;
        }

        if (technicalMatches >= 2) score += 10;
        else if (technicalMatches == 1) score += 5;

        if (isLikelyPrFluff) {
            score -= 34;
        } else if (effectivePrFluffMatches > 0 && technicalMatches == 1 && stars < 50 && upvotes < 15) {
            score -= 16;
        }

        if (securityReport.isHasSkillMd()) score += 5;
        if (detectedFiles.stream().anyMatch(f -> f.equalsIgnoreCase("AGENTS.md") || f.equalsIgnoreCase("mcp.json"))) {
            score += 4;
        }
        if (detectedFiles.stream().anyMatch(f -> f.toLowerCase(Locale.ROOT).contains("test"))) {
            score += 4;
        }

        if (highRisk) {
            score -= 18;
        } else if ("medium".equalsIgnoreCase(securityReport.getRiskLevel())) {
            score -= 6;
        }

        if (!highRisk && frontierLaunch) {
            score = Math.max(score, FRONTIER_MODEL_LAUNCH_MIN_SCORE);
        } else if (!highRisk && benchmarkReview) {
            score = Math.max(score, BENCHMARK_REVIEW_MIN_SCORE);
        }

        score = Math.max(15, Math.min(97, score));

        String verdict;
        if (highRisk && score < 65) {
            verdict = "skip";
        } else if (!highRisk && (frontierLaunch || benchmarkReview)) {
            verdict = "must_read";
        } else if (score >= 78) {
            verdict = "must_read";
        } else if (score >= 55) {
            verdict = "skim";
        } else {
            verdict = "skip";
        }

        String oneLiner = buildOneLiner(item, meta, stars, hnPoints, upvotes, detectedFiles, securityReport);
        List<String> highlights = buildHighlights(
                item, meta, stars, hnPoints, upvotes, detectedFiles, securityReport, isLikelyPrFluff, frontierLaunch, benchmarkReview
        );
        List<String> tags = inferTags(item, meta, securityReport, frontierLaunch, benchmarkReview);
        String fitScenarios = buildFitScenarios(item, securityReport, isLikelyPrFluff);

        ScoreVerdict calibrated = applyNicheDomainCap(item, score, verdict, tags, oneLiner);
        score = calibrated.score();
        verdict = calibrated.verdict();

        String cleanedTitle = cleanHeadline(item.getTitle());
        boolean titleIsChinese = containsChinese(cleanedTitle);
        boolean oneLinerIsChinese = containsChinese(oneLiner);
        boolean highlightsAreChinese = highlights.stream().anyMatch(VerificationAnalyzer::containsChinese);
        List<String> topHighlights = highlights.size() > MAX_BILINGUAL_HIGHLIGHTS
                ? new ArrayList<>(highlights.subList(0, MAX_BILINGUAL_HIGHLIGHTS))
                : new ArrayList<>(highlights);

        ItemAnalysisEntity analysis = new ItemAnalysisEntity();
        analysis.setItemId(item.getId());
        analysis.setOneLiner(oneLiner);
        analysis.setTitleZh(titleIsChinese ? cleanedTitle : null);
        analysis.setTitleEn(!titleIsChinese && !cleanedTitle.isBlank() ? cleanedTitle : null);
        analysis.setSummaryZh(oneLinerIsChinese ? oneLiner : null);
        analysis.setSummaryEn(!oneLinerIsChinese && !oneLiner.isBlank() ? oneLiner : null);
        analysis.setHighlightsZhJson(highlightsAreChinese ? topHighlights : new ArrayList<>());
        analysis.setHighlightsEnJson(highlightsAreChinese ? new ArrayList<>() : topHighlights);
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
                Map.of("role", "system", "content", buildSystemPrompt()),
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
        return parseLlmResponse(item, securityReport, parsed, properties.getLlm().getModel());
    }

    ItemAnalysisEntity parseLlmResponse(ItemEntity item,
                                        SecurityReport securityReport,
                                        JsonNode parsed,
                                        String modelName) {
        ItemAnalysisEntity analysis = new ItemAnalysisEntity();
        analysis.setItemId(item.getId());

        String rawOneLiner = readStringField(parsed, "one_liner", "oneLiner");
        String titleZh = readStringField(parsed, "title_zh", "titleZh");
        String titleEn = readStringField(parsed, "title_en", "titleEn");
        String summaryZh = readStringField(parsed, "summary_zh", "summaryZh");
        String summaryEn = readStringField(parsed, "summary_en", "summaryEn");

        // Graceful fallback when LLM returns partial JSON
        String cleanedItemTitle = cleanHeadline(item.getTitle());
        if (titleZh.isBlank() && containsChinese(cleanedItemTitle)) {
            titleZh = cleanedItemTitle;
        }
        if (titleEn.isBlank() && !cleanedItemTitle.isBlank() && !containsChinese(cleanedItemTitle)) {
            titleEn = cleanedItemTitle;
        }
        if (summaryZh.isBlank() && containsChinese(rawOneLiner)) {
            summaryZh = rawOneLiner;
        }
        if (summaryEn.isBlank() && !rawOneLiner.isBlank() && !containsChinese(rawOneLiner)) {
            summaryEn = rawOneLiner;
        }

        // Legacy one_liner always populated (= summaryZh when non-empty, else explicit one_liner, else summaryEn, else title)
        String resolvedOneLiner;
        if (!summaryZh.isBlank()) {
            resolvedOneLiner = summaryZh;
        } else if (!rawOneLiner.isBlank()) {
            resolvedOneLiner = rawOneLiner;
        } else if (!summaryEn.isBlank()) {
            resolvedOneLiner = summaryEn;
        } else {
            resolvedOneLiner = item.getTitle() != null ? item.getTitle().trim() : "";
        }

        analysis.setOneLiner(resolvedOneLiner);
        analysis.setTitleZh(titleZh.isBlank() ? null : titleZh);
        analysis.setTitleEn(titleEn.isBlank() ? null : titleEn);
        analysis.setSummaryZh(summaryZh.isBlank() ? null : summaryZh);
        analysis.setSummaryEn(summaryEn.isBlank() ? null : summaryEn);

        String rawVerdict = parsed.path("verdict").asText("skim").toLowerCase(Locale.ROOT);
        if (!Set.of("must_read", "skim", "skip").contains(rawVerdict)) {
            rawVerdict = "skim";
        }
        Integer legacyScore = readOptionalNumericInt(parsed, "score", "relevance_score");
        ScoreSubscores subscores = extractSubscores(parsed);
        CalibratedScoreResult synthesized = computeCalibratedScore(
                item, subscores, legacyScore != null ? legacyScore : 65, rawVerdict
        );
        int score = synthesized.score();
        String verdict = synthesized.verdict();
        boolean highRisk = "high".equalsIgnoreCase(securityReport.getRiskLevel());
        if (!highRisk && isFrontierModelLaunch(item.getTitle(), item.getCanonicalUrl(), item.getProvenance())) {
            score = Math.max(score, FRONTIER_MODEL_LAUNCH_MIN_SCORE);
            verdict = "must_read";
        } else if (!highRisk && isHandsOnBenchmarkReview(
                item.getTitle(),
                item.getRawSummary(),
                item.getRawContent(),
                item.getCanonicalUrl(),
                item.getProvenance())) {
            score = Math.max(score, BENCHMARK_REVIEW_MIN_SCORE);
            verdict = "must_read";
        }
        List<String> legacyHighlights = readStringArrayField(parsed, Integer.MAX_VALUE, "highlights");
        List<String> highlightsZh = readStringArrayField(parsed, MAX_BILINGUAL_HIGHLIGHTS, "highlights_zh", "highlightsZh");
        List<String> highlightsEn = readStringArrayField(parsed, MAX_BILINGUAL_HIGHLIGHTS, "highlights_en", "highlightsEn");

        if (highlightsZh.isEmpty() && !legacyHighlights.isEmpty()
                && legacyHighlights.stream().anyMatch(VerificationAnalyzer::containsChinese)) {
            highlightsZh = new ArrayList<>(legacyHighlights.subList(0, Math.min(MAX_BILINGUAL_HIGHLIGHTS, legacyHighlights.size())));
        }
        if (highlightsEn.isEmpty() && !legacyHighlights.isEmpty()
                && legacyHighlights.stream().noneMatch(VerificationAnalyzer::containsChinese)) {
            highlightsEn = new ArrayList<>(legacyHighlights.subList(0, Math.min(MAX_BILINGUAL_HIGHLIGHTS, legacyHighlights.size())));
        }

        // Legacy highlights_json = highlightsZh when non-empty, else legacy highlights, else highlightsEn, else [oneLiner]
        List<String> resolvedHighlights;
        if (!highlightsZh.isEmpty()) {
            resolvedHighlights = new ArrayList<>(highlightsZh);
        } else if (!legacyHighlights.isEmpty()) {
            resolvedHighlights = new ArrayList<>(legacyHighlights);
        } else if (!highlightsEn.isEmpty()) {
            resolvedHighlights = new ArrayList<>(highlightsEn);
        } else {
            resolvedHighlights = new ArrayList<>(List.of(resolvedOneLiner));
        }

        analysis.setHighlightsJson(resolvedHighlights);
        analysis.setHighlightsZhJson(highlightsZh);
        analysis.setHighlightsEnJson(highlightsEn);

        String defaultFitScenarios = isEnglishLanguage(properties.getAnalysisLanguage())
                ? "Useful for engineers evaluating tooling and patterns in this domain."
                : "适合评估该领域工程工具与架构实践的研发工程师参考。";
        String fitScenarios = readStringField(parsed, "fit_scenarios", "fitScenarios");
        analysis.setFitScenarios(fitScenarios.isBlank() ? defaultFitScenarios : fitScenarios);

        List<String> tags = new ArrayList<>();
        if (parsed.path("tags").isArray()) {
            for (JsonNode t : parsed.path("tags")) {
                if (!t.asText().isBlank()) tags.add(t.asText().trim().toLowerCase(Locale.ROOT));
            }
        }

        ScoreVerdict calibrated = applyNicheDomainCap(item, score, verdict, tags, summaryEn, summaryZh, resolvedOneLiner);
        analysis.setVerdict(calibrated.verdict());
        analysis.setScore(calibrated.score());
        analysis.setTagsJson(tags);
        analysis.setSecurityReportJson(securityReport);
        analysis.setModelName(modelName);
        analysis.setAnalyzedAt(OffsetDateTime.now());
        return analysis;
    }

    String buildSystemPrompt() {
        return buildSystemPrompt(properties.getAnalysisLanguage());
    }

    String buildSystemPrompt(String analysisLanguage) {
        String normalizedLang = normalizeAnalysisLanguage(analysisLanguage);
        String bilingualGuidance;
        if (normalizedLang.toLowerCase(Locale.ROOT).startsWith("en")) {
            bilingualGuidance =
                    "Bilingual output contract (single call, ALWAYS populate BOTH Chinese and English fields): " +
                    "- `title_zh`: Natural, punchy, news-style Simplified Chinese headline (16-28 Chinese characters). " +
                    "Remove trailing verbose subtitles or `owner/repo —` boilerplate unless essential; keep iconic product/project names " +
                    "(e.g., deer-flow, Claude Code, Gemini Audio, Antigravity SDK, Lean 4, SKILL.md, MCP, FlashMLA) intact. " +
                    "- `title_en`: Clean, concise English headline (keep/refine concisely if original is English; translate cleanly if original is Chinese). " +
                    "- `summary_zh`: 2-3 sentences of plain, jargon-friendly Simplified Chinese explaining what it is, what problem it solves, " +
                    "and why it matters or how developers can use it. Explain niche English jargon (e.g., harness, sandbox, worktree, formal verification) " +
                    "naturally in plain Chinese or brief parentheses. Never repeat the title verbatim or use vague filler. " +
                    "- `summary_en`: 2-3 crisp, factual English sentences summarizing the core release/finding and practical impact. " +
                    "- `highlights_zh`: Array of up to 3 short, concrete Simplified Chinese bullet takeaways (no fluff). " +
                    "- `highlights_en`: Array of up to 3 short, concrete English bullet takeaways (no fluff). " +
                    "- `one_liner`: Mirror `summary_zh` when available (or concise, natural technical English hook), and `fit_scenarios` in concise technical English. " +
                    "Keep `verdict` as 'must_read'|'skim'|'skip' and `tags` as 3-5 concise lowercase slugs. ";
        } else {
            bilingualGuidance =
                    "Bilingual output contract (single call, ALWAYS populate BOTH Simplified Chinese 简体中文 and English fields): " +
                    "- `title_zh`: Natural, punchy, news-style Simplified Chinese headline (16-28 Chinese characters, 简体中文). " +
                    "NO trailing verbose subtitle or `owner/repo —` boilerplate unless essential; preserve iconic product/project names " +
                    "(e.g., deer-flow, Claude Code, Gemini Audio, Antigravity SDK, Lean 4, SKILL.md, MCP, Worktree, FlashMLA) verbatim. " +
                    "- `title_en`: Clean, concise English headline (refine/keep concise if original is already clean English; translate cleanly to natural English if original is Chinese). " +
                    "- `summary_zh`: 2-3 sentences of plain, jargon-friendly Simplified Chinese (\"说人话\") explaining what it is, what concrete problem it solves, " +
                    "and why it matters / how developers can use it; when niche English technical jargon appears (like harness, sandbox, worktree, formal verification), " +
                    "explain it naturally in plain Chinese or with brief parentheses. Explicitly FORBIDDEN to use vague boilerplate like \"这是一个开发者工具\" or repeat the title verbatim. " +
                    "- `summary_en`: 2-3 crisp, factual English sentences summarizing the core release/finding and practical engineering impact. " +
                    "- `highlights_zh`: Array of up to 3 short, concrete Simplified Chinese bullet takeaways (each <= 35 Chinese characters, no fluff). " +
                    "- `highlights_en`: Array of up to 3 short, concrete English bullet takeaways (no fluff). " +
                    "- `one_liner`: Set equal to `summary_zh` (legacy compatibility), `highlights`: mirror `highlights_zh`, and `fit_scenarios`: crisp Simplified Chinese describing who should read/use this. " +
                    "Keep `verdict` as 'must_read'|'skim'|'skip' and `tags` as 3-5 concise lowercase slugs. ";
        }
        return "You are Fathom, a rigorous staff-engineer signal verification analyst. " +
                "Evaluate technical depth, real-world engineering leverage, and security hygiene. " +
                "Scoring policy: " +
                "1) Major Frontier Model Launches & Core Platform Releases (OpenAI GPT/Codex/o-series, Anthropic Claude/Claude Code, " +
                "Google Gemini/DeepMind, DeepSeek, Qwen, Meta Llama — titles like \"Introducing GPT-6.3 Astra\", \"Claude ...\", " +
                "\"DeepSeek-...\", \"Gemini ...\") are HIGH-VALUE (verdict 'must_read', score 82-96) for AI developers EVEN WHEN the RSS excerpt is brief; " +
                "NEVER dismiss a flagship model launch as marketing fluff just because the feed omitted the full blog text. " +
                "2) Hands-on Engineering Evaluations & Benchmarks (articles comparing concrete benchmarks like Terminal-Bench, SWE-bench, " +
                "or Artificial Analysis, cost-per-task, latency, API speed/limits, or real coding experiments from engineering blogs such as Simon Willison) " +
                "are HIGH-VALUE (verdict 'must_read', score 78-92). " +
                "3) Also boost genuine technical reports, System Cards, architecture deep-dives, postmortems, benchmarks/evals, " +
                "Agent/Harness/Skill engineering posts, open-weight releases, and high-upvote research papers (verdict 'must_read', score >= 80). " +
                "4) Still penalize LOW (verdict 'skip', score 10-35) pure marketing, corporate PR, enterprise customer case studies " +
                "(\"How <Company> and OpenAI...\"), partnership/sponsorship/award/funding/hiring/policy/board/office/event-only announcements " +
                "from AI lab blogs, automated canary builds with no changelog, and casual non-technical chat threads when they lack concrete engineering substance. " +
                "5) Audience Generality & Broad Developer Utility: " +
                "Score 80-100 (verdict 'must_read') is STRICTLY reserved for broadly applicable AI/software engineering signals — " +
                "frontier model launches/evals, widely reusable agent harnesses/frameworks/SDKs, general-purpose developer/CLI/MCP tools, " +
                "architecture/performance breakthroughs, or widely applicable engineering practices. " +
                "Ultra-niche, single-country/regional, or non-software domain dataset/registry repositories (e.g., a single country's statutes/laws, " +
                "local tax/municipal/electoral data, narrow legal/medical/academic corpora where MCP or SKILL.md is only a secondary query interface) " +
                "MUST NOT receive 'must_read' (>= 80), even if the README is highly rigorous, has zero marketing fluff, or passes SKILL.md security checks; " +
                "cap them at score 60-72 with verdict 'skim'. " +
                "6) 4-Dimension Subscore Rubric & Anti-Anchoring Calibration: " +
                "Always populate `subscores` with 4 independent integer ratings (1-10): " +
                "- `technical_depth` (1-10): engineering originality, architectural depth, benchmarks, or concrete proof (1-3 shallow/wrapper, 4-6 incremental, 7-8 strong engineering, 9-10 breakthrough). " +
                "- `practical_utility` (1-10): how directly useful/adoptable this is for developers today (1-3 abstract/hype, 4-6 situational, 7-8 immediately useful tool/pattern, 9-10 daily-driver must-have). " +
                "- `audience_breadth` (1-10): generality across AI & software engineers (1-3 ultra-niche regional/single-jurisdiction/hobby dataset, 4-6 narrow sub-domain, 7-8 broad AI/dev engineering, 9-10 industry-wide impact). " +
                "- `source_authority` (1-10): first-party primary signal vs secondary recap (1-4 aggregator/hearsay/fluff, 5-7 indie release or community discussion, 8-10 official lab release, foundational paper, or deeply verified primary engineering writeup). " +
                "Score each of the 4 dimensions independently using the full 1-10 range — do NOT default every good item to identical numbers (like 8/8/8/8) or anchor monolithic scores to fixed bucket integers; differentiate sharply between flagship releases, high-leverage tools, incremental updates, and niche scripts. " +
                bilingualGuidance +
                "Return ONLY valid JSON with keys: title_zh (string), title_en (string), summary_zh (string), summary_en (string), " +
                "highlights_zh (array of up to 3 concise strings), highlights_en (array of up to 3 concise strings), " +
                "one_liner (string), verdict ('must_read'|'skim'|'skip'), " +
                "subscores (object with integer 1-10 keys: technical_depth, practical_utility, audience_breadth, source_authority), " +
                "score (int 0-100), highlights (array of up to 3 concise strings), fit_scenarios (string), tags (array of 3-5 lowercase tags).";
    }

    public static boolean isCorporatePrOrCustomerTitle(String title) {
        if (title == null || title.isBlank()) {
            return false;
        }
        return CORPORATE_PR_TITLE_PATTERN.matcher(title).find();
    }

    public static boolean isFrontierModelLaunch(String title, String canonicalUrl, String provenance) {
        if (title == null || title.isBlank()) {
            return false;
        }
        boolean isOfficialLabSource = isFrontierLabUrl(canonicalUrl)
                || "official".equalsIgnoreCase(provenance == null ? "" : provenance.trim());
        if (!isOfficialLabSource) {
            return false;
        }
        if (isCorporatePrOrCustomerTitle(title)) {
            return false;
        }
        if (FLAGSHIP_ARTIFACT_PATTERN.matcher(title).find()) {
            return true;
        }
        return LAUNCH_VERB_PATTERN.matcher(title).find() && FRONTIER_MODEL_PATTERN.matcher(title).find();
    }

    public static boolean isHandsOnBenchmarkReview(String title,
                                                   String rawSummary,
                                                   String rawContent,
                                                   String canonicalUrl,
                                                   String provenance) {
        if (isCorporatePrOrCustomerTitle(title)) {
            return false;
        }
        String contentSlice = rawContent == null ? "" : (rawContent.length() > 6000 ? rawContent.substring(0, 6000) : rawContent);
        String corpus = ((title == null ? "" : title) + " "
                + (rawSummary == null ? "" : rawSummary) + " "
                + contentSlice).toLowerCase(Locale.ROOT);
        if (corpus.isBlank()) {
            return false;
        }

        int namedCount = countDistinctMatchesStatic(corpus, NAMED_BENCHMARK_MARKERS);
        int strongCount = countDistinctMatchesStatic(corpus, STRONG_EVAL_MARKERS);
        int supportingCount = countDistinctMatchesStatic(corpus, SUPPORTING_EVAL_MARKERS);
        int totalCount = strongCount + supportingCount;

        String prov = provenance == null ? "" : provenance.trim().toLowerCase(Locale.ROOT);
        boolean isEngineeringSource = "engineering_blog".equals(prov)
                || "official".equals(prov)
                || isEngineeringBlogUrl(canonicalUrl);

        if (isEngineeringSource && namedCount >= 1 && totalCount >= 2) {
            return true;
        }
        if (strongCount >= 2 && totalCount >= 3) {
            return true;
        }
        return isEngineeringSource && strongCount >= 1 && totalCount >= 3;
    }

    private static boolean isFrontierLabUrl(String canonicalUrl) {
        if (canonicalUrl == null || canonicalUrl.isBlank()) {
            return false;
        }
        try {
            URI uri = URI.create(canonicalUrl.trim());
            String host = uri.getHost() == null ? "" : uri.getHost().toLowerCase(Locale.ROOT);
            String path = uri.getPath() == null ? "" : uri.getPath().toLowerCase(Locale.ROOT);
            if (host.isEmpty()) {
                return false;
            }
            if (host.equals("openai.com") || host.endsWith(".openai.com")
                    || host.equals("anthropic.com") || host.endsWith(".anthropic.com")
                    || host.equals("deepmind.google") || host.endsWith(".deepmind.google")
                    || host.equals("blog.google") || host.endsWith(".blog.google")
                    || host.equals("ai.google.dev") || host.endsWith(".ai.google.dev")
                    || host.equals("ai.meta.com") || host.equals("llama.com") || host.endsWith(".llama.com")
                    || host.contains("deepseek")
                    || host.contains("qwen")) {
                return true;
            }
            if (host.equals("github.com") || host.endsWith(".github.com")) {
                for (String prefix : FRONTIER_GITHUB_ORG_PREFIXES) {
                    if (path.startsWith(prefix)) {
                        return true;
                    }
                }
            }
            return false;
        } catch (Exception ignored) {
            String lower = canonicalUrl.toLowerCase(Locale.ROOT);
            return lower.contains("openai.com")
                    || lower.contains("anthropic.com")
                    || lower.contains("deepmind.google")
                    || lower.contains("blog.google")
                    || lower.contains("deepseek")
                    || lower.contains("qwen");
        }
    }

    private static boolean isEngineeringBlogUrl(String canonicalUrl) {
        if (canonicalUrl == null || canonicalUrl.isBlank()) {
            return false;
        }
        try {
            URI uri = URI.create(canonicalUrl.trim());
            String host = uri.getHost() == null ? "" : uri.getHost().toLowerCase(Locale.ROOT);
            return host.equals("simonwillison.net") || host.endsWith(".simonwillison.net");
        } catch (Exception ignored) {
            return false;
        }
    }

    record ScoreVerdict(int score, String verdict) {
    }

    private static int clampInt(int value, int min, int max) {
        return Math.max(min, Math.min(max, value));
    }

    private static int toIntStatic(Object value) {
        if (value instanceof Number n) return n.intValue();
        try {
            return value == null ? 0 : Integer.parseInt(String.valueOf(value).trim());
        } catch (Exception e) {
            return 0;
        }
    }

    private static Integer readOptionalNumericInt(JsonNode node, String... fieldNames) {
        if (node == null || node.isNull() || !node.isObject()) {
            return null;
        }
        for (String name : fieldNames) {
            if (!node.hasNonNull(name)) {
                continue;
            }
            JsonNode child = node.path(name);
            if (child.isNumber()) {
                double d = child.asDouble();
                if (Double.isFinite(d)) {
                    return (int) Math.round(d);
                }
            } else if (child.isTextual()) {
                String trimmed = child.asText("").trim();
                if (NUMERIC_STRING_PATTERN.matcher(trimmed).matches()) {
                    double d = Double.parseDouble(trimmed);
                    if (Double.isFinite(d)) {
                        return (int) Math.round(d);
                    }
                }
            }
        }
        return null;
    }

    public static ScoreSubscores extractSubscores(JsonNode parsed) {
        if (parsed == null || parsed.isNull() || !parsed.isObject()) {
            return null;
        }
        JsonNode nested = parsed.path("subscores").isObject() ? parsed.path("subscores") : null;

        Integer td = readOptionalNumericInt(nested, "technical_depth", "technicalDepth");
        if (td == null) td = readOptionalNumericInt(parsed, "technical_depth", "technicalDepth");

        Integer pu = readOptionalNumericInt(nested, "practical_utility", "practicalUtility");
        if (pu == null) pu = readOptionalNumericInt(parsed, "practical_utility", "practicalUtility");

        Integer ab = readOptionalNumericInt(nested, "audience_breadth", "audienceBreadth");
        if (ab == null) ab = readOptionalNumericInt(parsed, "audience_breadth", "audienceBreadth");

        Integer sa = readOptionalNumericInt(nested, "source_authority", "sourceAuthority");
        if (sa == null) sa = readOptionalNumericInt(parsed, "source_authority", "sourceAuthority");

        if (td == null || pu == null || ab == null || sa == null) {
            return null;
        }
        return new ScoreSubscores(
                clampInt(td, 1, 10),
                clampInt(pu, 1, 10),
                clampInt(ab, 1, 10),
                clampInt(sa, 1, 10)
        );
    }

    private static int extractStars(Map<String, Object> meta) {
        if (meta == null || meta.isEmpty()) return 0;
        return Math.max(0, Math.max(toIntStatic(meta.get("stars")), toIntStatic(meta.get("stargazers_count"))));
    }

    private static int extractPoints(Map<String, Object> meta) {
        if (meta == null || meta.isEmpty()) return 0;
        return Math.max(0, Math.max(
                toIntStatic(meta.get("points")),
                Math.max(toIntStatic(meta.get("hn_points")), toIntStatic(meta.get("upvotes")))
        ));
    }

    public static int computeTractionBonus(ItemEntity item) {
        Map<String, Object> meta = item != null && item.getMetadataJson() != null ? item.getMetadataJson() : Map.of();
        int stars = extractStars(meta);
        int points = extractPoints(meta);

        if (stars > 0 || points > 0) {
            int starScore = stars > 0 ? Math.min(10, (int) Math.round(Math.log10(stars + 1.0) * 2.0)) : 0;
            int pointScore = points > 0 ? Math.min(10, (int) Math.round(Math.log10(points * 5.0 + 1.0) * 2.5)) : 0;
            return Math.max(starScore, pointScore);
        }

        String prov = item != null && item.getProvenance() != null
                ? item.getProvenance().trim().toLowerCase(Locale.ROOT)
                : "";
        Object rawSourceType = meta.get("source_type");
        String sourceType = rawSourceType != null ? String.valueOf(rawSourceType).trim().toLowerCase(Locale.ROOT) : "";
        String url = item != null && item.getCanonicalUrl() != null ? item.getCanonicalUrl().trim() : "";
        String urlLower = url.toLowerCase(Locale.ROOT);
        String author = item != null && item.getAuthor() != null ? item.getAuthor() : "";
        String sourceName = meta.get("source_name") != null ? String.valueOf(meta.get("source_name")).trim() : "";
        String organization = meta.get("organization") != null ? String.valueOf(meta.get("organization")).trim() : "";
        String sourceText = author + " " + sourceName + " " + organization;

        boolean isPaper = "hf_papers".equals(prov)
                || "hf_papers".equals(sourceType)
                || meta.containsKey("arxivId")
                || meta.containsKey("arxiv_id")
                || urlLower.contains("huggingface.co/papers")
                || urlLower.contains("arxiv.org/");

        boolean isOfficialLab = !isPaper && (
                "lab_blog".equals(prov)
                        || "official".equals(prov)
                        || isFrontierLabUrl(url)
                        || urlLower.contains("huggingface.co/blog")
                        || OFFICIAL_LAB_NAME_PATTERN.matcher(sourceText).find()
        );
        if (isOfficialLab) {
            return 7;
        }

        boolean isTechnicalEssay = isPaper
                || "rss_blog".equals(prov)
                || "engineering_blog".equals(prov)
                || "rss".equals(sourceType)
                || urlLower.contains("simonwillison.net")
                || urlLower.contains("lilianweng.github.io")
                || urlLower.contains("huyenchip.com")
                || urlLower.contains("latent.space")
                || TECHNICAL_ESSAY_NAME_PATTERN.matcher(sourceText).find();
        if (isTechnicalEssay) {
            return 5;
        }

        return 3;
    }

    public static CalibratedScoreResult computeCalibratedScore(ItemEntity item,
                                                               ScoreSubscores subscores,
                                                               Integer legacyScore,
                                                               String rawVerdict) {
        int tractionBonus = computeTractionBonus(item);
        boolean isSkip = "skip".equalsIgnoreCase(rawVerdict);
        int score;
        boolean usedSubscores = false;

        if (subscores != null) {
            usedSubscores = true;
            int td = clampInt(subscores.technicalDepth(), 1, 10);
            int pu = clampInt(subscores.practicalUtility(), 1, 10);
            int ab = clampInt(subscores.audienceBreadth(), 1, 10);
            int sa = clampInt(subscores.sourceAuthority(), 1, 10);
            double aiBase = td * 3.0 + pu * 2.5 + ab * 2.5 + sa * 1.0;
            score = clampInt((int) Math.round(aiBase + tractionBonus), 5, 96);
            if (isSkip) {
                score = Math.min(score, SKIP_MAX_SCORE);
            }
        } else {
            int baseLegacy = clampInt(legacyScore != null ? legacyScore : 65, 0, 100);
            if (isSkip) {
                score = Math.min(baseLegacy, SKIP_MAX_SCORE);
            } else {
                Map<String, Object> meta = item != null && item.getMetadataJson() != null ? item.getMetadataJson() : Map.of();
                int stars = extractStars(meta);
                int points = extractPoints(meta);
                if (stars > 0 || points > 0) {
                    int delta = clampInt(tractionBonus - 6, -3, 4);
                    score = clampInt(baseLegacy + delta, 5, 96);
                } else {
                    score = clampInt(baseLegacy, 5, 96);
                }
            }
        }

        String verdict;
        if (isSkip) {
            verdict = "skip";
        } else if (score >= 80) {
            verdict = "must_read";
        } else if (score >= 58) {
            verdict = "skim";
        } else {
            verdict = "skip";
        }

        return new CalibratedScoreResult(score, verdict, tractionBonus, usedSubscores);
    }

    private static boolean isGitHubRepoUrl(String canonicalUrl) {
        if (canonicalUrl == null || canonicalUrl.isBlank()) {
            return false;
        }
        try {
            URI uri = URI.create(canonicalUrl.trim());
            String host = uri.getHost() == null ? "" : uri.getHost().toLowerCase(Locale.ROOT);
            if (!host.equals("github.com") && !host.endsWith(".github.com")) {
                return false;
            }
            String path = uri.getPath() == null ? "" : uri.getPath();
            String[] segments = Arrays.stream(path.split("/")).filter(s -> !s.isBlank()).toArray(String[]::new);
            return segments.length >= 2;
        } catch (Exception ignored) {
            return canonicalUrl.toLowerCase(Locale.ROOT).contains("github.com/");
        }
    }

    private static boolean isProtectedCoreDevGitHubRepo(String canonicalUrl) {
        if (canonicalUrl == null || canonicalUrl.isBlank()) {
            return false;
        }
        try {
            URI uri = URI.create(canonicalUrl.trim());
            String host = uri.getHost() == null ? "" : uri.getHost().toLowerCase(Locale.ROOT);
            if (!host.equals("github.com") && !host.endsWith(".github.com")) {
                return false;
            }
            String path = uri.getPath() == null ? "" : uri.getPath().toLowerCase(Locale.ROOT);
            for (String prefix : PROTECTED_CORE_DEV_GITHUB_ORG_PREFIXES) {
                if (path.startsWith(prefix)) {
                    return true;
                }
            }
            return false;
        } catch (Exception ignored) {
            return false;
        }
    }

    public static boolean isNicheRegionalDomainRepo(ItemEntity item, Collection<String> tags, String... extraSummaries) {
        if (item == null) {
            return false;
        }
        if (isFrontierModelLaunch(item.getTitle(), item.getCanonicalUrl(), item.getProvenance())
                || isFrontierLabUrl(item.getCanonicalUrl())
                || isProtectedCoreDevGitHubRepo(item.getCanonicalUrl())) {
            return false;
        }
        boolean isRepoSignal = isGitHubRepoUrl(item.getCanonicalUrl())
                || "github_radar".equalsIgnoreCase(item.getProvenance() == null ? "" : item.getProvenance().trim());
        if (!isRepoSignal) {
            return false;
        }

        StringBuilder corpusBuilder = new StringBuilder();
        if (item.getTitle() != null) corpusBuilder.append(' ').append(item.getTitle());
        if (item.getCanonicalUrl() != null) corpusBuilder.append(' ').append(item.getCanonicalUrl());
        if (item.getRawSummary() != null) corpusBuilder.append(' ').append(item.getRawSummary());
        Map<String, Object> meta = item.getMetadataJson();
        if (meta != null) {
            Object topics = meta.get("topics");
            if (topics instanceof Collection<?> col) {
                for (Object topic : col) {
                    if (topic != null) corpusBuilder.append(' ').append(topic);
                }
            }
            Object repoFullName = meta.get("repo_full_name");
            if (repoFullName != null) {
                corpusBuilder.append(' ').append(repoFullName);
            }
        }
        if (tags != null) {
            for (String tag : tags) {
                if (tag != null) corpusBuilder.append(' ').append(tag);
            }
        }
        if (extraSummaries != null) {
            for (String extra : extraSummaries) {
                if (extra != null && !extra.isBlank()) {
                    corpusBuilder.append(' ').append(extra);
                }
            }
        }

        String corpus = corpusBuilder.toString().toLowerCase(Locale.ROOT);
        if (corpus.isBlank()) {
            return false;
        }
        for (String marker : NICHE_DOMAIN_STRONG_MARKERS) {
            if (corpus.contains(marker)) {
                return true;
            }
        }
        int termMatches = 0;
        for (Pattern pattern : NICHE_DOMAIN_TERM_PATTERNS) {
            if (pattern.matcher(corpus).find()) {
                termMatches++;
                if (termMatches >= 2) {
                    return true;
                }
            }
        }
        return false;
    }

    static ScoreVerdict applyNicheDomainCap(ItemEntity item,
                                            int score,
                                            String verdict,
                                            Collection<String> tags,
                                            String... extraSummaries) {
        if (!isNicheRegionalDomainRepo(item, tags, extraSummaries)) {
            return new ScoreVerdict(score, verdict);
        }
        int cappedScore = score > NICHE_DOMAIN_SCORE_THRESHOLD ? Math.min(score, NICHE_DOMAIN_SCORE_CAP) : score;
        String cappedVerdict = "must_read".equalsIgnoreCase(verdict) ? "skim" : verdict;
        return new ScoreVerdict(cappedScore, cappedVerdict);
    }

    private static int countDistinctMatchesStatic(String corpus, List<String> markers) {
        int count = 0;
        for (String marker : markers) {
            if (corpus.contains(marker)) {
                count++;
            }
        }
        return count;
    }

    private static String normalizeAnalysisLanguage(String language) {
        return (language == null || language.isBlank()) ? "zh-CN" : language.trim();
    }

    private static boolean isEnglishLanguage(String language) {
        return normalizeAnalysisLanguage(language).toLowerCase(Locale.ROOT).startsWith("en");
    }

    public static String stripHtmlAndBadgeNoise(String raw) {
        if (raw == null || raw.isEmpty()) {
            return "";
        }
        String text = raw.replace("\r\n", "\n").replace("\r", "\n");
        text = HTML_COMMENT_PATTERN.matcher(text).replaceAll(" ");
        text = NON_CONTENT_HTML_BLOCK_PATTERN.matcher(text).replaceAll(" ");
        text = LINKED_BADGE_PATTERN.matcher(text).replaceAll(" ");
        text = MD_IMAGE_PATTERN.matcher(text).replaceAll(" ");
        text = BLOCK_HTML_TAG_PATTERN.matcher(text).replaceAll("\n");
        text = HTML_TAG_PATTERN.matcher(text).replaceAll(" ");
        text = text.replace("&nbsp;", " ")
                .replace("&NBSP;", " ")
                .replace("&amp;", "&")
                .replace("&AMP;", "&")
                .replace("&lt;", "<")
                .replace("&LT;", "<")
                .replace("&gt;", ">")
                .replace("&GT;", ">")
                .replace("&quot;", "\"")
                .replace("&QUOT;", "\"")
                .replace("&#39;", "'")
                .replace("&apos;", "'")
                .replace("&APOS;", "'");
        String[] lines = text.split("\n", -1);
        StringBuilder normalized = new StringBuilder(text.length());
        for (int i = 0; i < lines.length; i++) {
            if (i > 0) {
                normalized.append('\n');
            }
            normalized.append(HORIZONTAL_WHITESPACE_PATTERN.matcher(lines[i]).replaceAll(" ").trim());
        }
        return EXCESS_NEWLINES_PATTERN.matcher(normalized.toString()).replaceAll("\n\n").trim();
    }

    private static int findCleanBackwardCut(String text, int limit) {
        if (text.length() <= limit) {
            return text.length();
        }
        int minCut = (int) Math.floor(limit * 0.8);
        int lastNewline = text.lastIndexOf('\n', limit - 1);
        if (lastNewline >= minCut) {
            return lastNewline;
        }
        for (int i = limit - 1; i >= minCut; i--) {
            char ch = text.charAt(i);
            if (ch == '。' || ch == '！' || ch == '？') {
                return i + 1;
            }
            if ((ch == '.' || ch == '!' || ch == '?')
                    && (i + 1 == limit || Character.isWhitespace(text.charAt(i + 1)))) {
                return i + 1;
            }
        }
        int lastSpace = text.lastIndexOf(' ', limit - 1);
        if (lastSpace >= minCut) {
            return lastSpace;
        }
        return limit;
    }

    private static int findCleanForwardStart(String text, int maxSkip) {
        int limit = Math.min(text.length(), maxSkip);
        int firstNewline = text.indexOf('\n');
        if (firstNewline >= 0 && firstNewline < limit) {
            return firstNewline + 1;
        }
        for (int i = 0; i < limit; i++) {
            char ch = text.charAt(i);
            if (ch == '。' || ch == '！' || ch == '？') {
                return i + 1;
            }
            if ((ch == '.' || ch == '!' || ch == '?')
                    && i + 1 < text.length()
                    && Character.isWhitespace(text.charAt(i + 1))) {
                return i + 2;
            }
        }
        int firstSpace = text.indexOf(' ');
        if (firstSpace >= 0 && firstSpace < limit) {
            return firstSpace + 1;
        }
        return 0;
    }

    public static String truncatePromptText(String raw, int maxChars) {
        String cleaned = stripHtmlAndBadgeNoise(raw);
        if (cleaned.isEmpty() || maxChars <= 0) {
            return "";
        }
        if (cleaned.length() <= maxChars) {
            return cleaned;
        }
        if (maxChars == 1) {
            return "…";
        }
        int budget = maxChars - 1;
        int cut = findCleanBackwardCut(cleaned, budget);
        String head = cleaned.substring(0, cut).stripTrailing();
        String result = head + "…";
        return result.length() <= maxChars ? result : result.substring(0, maxChars);
    }

    public static String truncatePromptContentHeadTail(String raw, int maxChars, int headChars, int tailChars) {
        String cleaned = stripHtmlAndBadgeNoise(raw);
        if (cleaned.isEmpty() || maxChars <= 0) {
            return "";
        }
        if (cleaned.length() <= maxChars) {
            return cleaned;
        }
        String sep = PROMPT_TRUNCATION_SEPARATOR;
        if (maxChars <= sep.length() + 20) {
            return truncatePromptText(cleaned, maxChars);
        }
        int headBudget = Math.max(0, Math.min(headChars, maxChars) - sep.length());
        int tailBudget = Math.max(0, Math.min(tailChars, maxChars - headBudget - sep.length()));
        if (tailBudget <= 0) {
            return truncatePromptText(cleaned, maxChars);
        }
        int headCut = findCleanBackwardCut(cleaned, headBudget);
        String head = cleaned.substring(0, headCut).stripTrailing();

        String tailRaw = cleaned.substring(cleaned.length() - tailBudget);
        int tailStart = findCleanForwardStart(tailRaw, (int) Math.floor(tailBudget * 0.2));
        String tail = tailRaw.substring(tailStart).stripLeading();

        String combined = head + sep + tail;
        return combined.length() <= maxChars ? combined : combined.substring(0, maxChars);
    }

    private Map<String, Object> sanitizeMetadataForPrompt(Map<String, Object> metadata) {
        if (metadata == null || metadata.isEmpty()) {
            return Map.of();
        }
        Map<String, Object> lean = new LinkedHashMap<>();
        for (Map.Entry<String, Object> entry : metadata.entrySet()) {
            if ("skill_md_content".equals(entry.getKey())) {
                continue;
            }
            Object value = entry.getValue();
            if (value instanceof String s && s.length() > MAX_LLM_METADATA_STRING_CHARS) {
                lean.put(entry.getKey(), truncatePromptText(s, MAX_LLM_METADATA_STRING_CHARS));
            } else {
                lean.put(entry.getKey(), value);
            }
        }
        return lean;
    }

    private String serializePromptMetadata(Map<String, Object> metadata) {
        Map<String, Object> lean = sanitizeMetadataForPrompt(metadata);
        try {
            return objectMapper.writeValueAsString(lean);
        } catch (Exception e) {
            return lean.toString();
        }
    }

    String buildPrompt(ItemEntity item, SecurityReport securityReport) {
        Map<String, Object> meta = item.getMetadataJson() != null ? item.getMetadataJson() : Map.of();
        String rawSkillMd = meta.get("skill_md_content") != null ? String.valueOf(meta.get("skill_md_content")) : "";
        String summary = truncatePromptText(item.getRawSummary(), MAX_LLM_RAW_SUMMARY_CHARS);
        String rawSource = (item.getRawContent() != null && !item.getRawContent().isBlank())
                ? item.getRawContent()
                : item.getRawSummary();
        String excerpt = truncatePromptContentHeadTail(
                rawSource,
                MAX_LLM_RAW_CONTENT_CHARS,
                LLM_RAW_CONTENT_HEAD_CHARS,
                LLM_RAW_CONTENT_TAIL_CHARS
        );
        String skillMdExcerpt = truncatePromptText(rawSkillMd, MAX_LLM_SKILL_MD_CHARS);
        String skillMdSection = skillMdExcerpt.isEmpty()
                ? ""
                : "\nSKILL.md Excerpt:\n" + skillMdExcerpt;
        String briefExcerptNote = excerpt.length() < 250
                ? "\nNote: Feed excerpt is brief; evaluate importance using title, provenance, and URL without penalizing major model launches for short RSS teasers."
                : "";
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
                %s%s%s
                """.formatted(
                item.getTitle(),
                item.getCanonicalUrl(),
                item.getContentType(),
                item.getProvenance(),
                item.getAuthor(),
                serializePromptMetadata(meta),
                securityReport.getRiskLevel(),
                securityReport.isHasSkillMd(),
                securityReport.getFindings().size(),
                summary,
                excerpt,
                skillMdSection,
                briefExcerptNote
        );
    }

    private String buildOneLiner(ItemEntity item,
                                 Map<String, Object> meta,
                                 int stars,
                                 int hnPoints,
                                 int upvotes,
                                 List<String> detectedFiles,
                                 SecurityReport securityReport) {
        String extracted = extractInformativeSnippet(item.getRawSummary(), item.getRawContent(), item.getTitle());
        if (!extracted.isBlank()) {
            return extracted;
        }
        if (stars > 0) {
            String lang = String.valueOf(meta.getOrDefault("language", "")).trim();
            String langPart = (!lang.isBlank() && !"null".equalsIgnoreCase(lang)) ? " · " + lang : "";
            String filesPart = !detectedFiles.isEmpty()
                    ? " (" + String.join(", ", detectedFiles.subList(0, Math.min(3, detectedFiles.size()))) + ")"
                    : "";
            return String.format("%s (%d GitHub stars%s)%s — %s signal with %s security risk.",
                    item.getTitle(), stars, langPart, filesPart, item.getContentType(), securityReport.getRiskLevel());
        }
        if (hnPoints > 0) {
            int comments = toInt(meta.get("hn_comments"));
            String commentsPart = comments > 0 ? ", " + comments + " comments" : "";
            return String.format("%s (%d HN points%s) — community-validated developer signal.",
                    item.getTitle(), hnPoints, commentsPart);
        }
        if (upvotes > 0) {
            String arxivId = meta.get("arxivId") != null ? String.valueOf(meta.get("arxivId")).trim() : "";
            String arxivPart = !arxivId.isBlank() ? " · arXiv:" + arxivId : "";
            return String.format("%s (%d Hugging Face upvotes%s) — high-traction research paper.",
                    item.getTitle(), upvotes, arxivPart);
        }
        return String.format("%s (%s · %s) — queued for engineering verification.",
                item.getTitle(), item.getContentType(), item.getProvenance());
    }

    static String extractInformativeSnippet(String rawSummary, String rawContent, String title) {
        String fromSummary = extractFirstInformativeSentence(rawSummary, title);
        if (!fromSummary.isBlank()) {
            return fromSummary;
        }
        return extractFirstInformativeSentence(rawContent, title);
    }

    private static String extractFirstInformativeSentence(String source, String title) {
        if (source == null || source.isBlank()) {
            return "";
        }
        String normalizedTitle = normalizeForComparison(title);
        String withoutCode = CODE_FENCE_PATTERN.matcher(source).replaceAll("\n");
        String[] lines = withoutCode.split("\\r?\\n");
        for (String rawLine : lines) {
            String cleaned = cleanSnippetLine(rawLine);
            if (!isInformativeCandidate(cleaned, normalizedTitle)) {
                continue;
            }
            String sentence = takeFirstCleanSentences(cleaned, 165);
            if (isInformativeCandidate(sentence, normalizedTitle)) {
                return sentence;
            }
        }
        return "";
    }

    private static String cleanSnippetLine(String rawLine) {
        if (rawLine == null || rawLine.isBlank()) {
            return "";
        }
        String text = MD_IMAGE_PATTERN.matcher(rawLine).replaceAll(" ");
        text = MD_LINK_PATTERN.matcher(text).replaceAll("$1");
        text = HTML_TAG_PATTERN.matcher(text).replaceAll(" ");
        text = LEADING_MD_PREFIX.matcher(text).replaceFirst("");
        text = text.replace("**", "").replace("__", "").replace("`", "");
        return text.replaceAll("\\s+", " ").trim();
    }

    private static boolean isInformativeCandidate(String candidate, String normalizedTitle) {
        if (candidate == null || candidate.length() < 16) {
            return false;
        }
        String lower = candidate.toLowerCase(Locale.ROOT);
        if (GENERIC_SECTION_HEADINGS.contains(lower)) {
            return false;
        }
        if (TABLE_DIVIDER_PATTERN.matcher(candidate).matches() || PURE_URL_PATTERN.matcher(candidate).matches()) {
            return false;
        }
        if (lower.startsWith("manually submitted url (") || lower.startsWith("github repository queued for inspection")) {
            return false;
        }
        if (!normalizedTitle.isEmpty() && normalizedTitle.equals(normalizeForComparison(candidate))) {
            return false;
        }
        return true;
    }

    private static String normalizeForComparison(String text) {
        if (text == null || text.isBlank()) {
            return "";
        }
        return NORMALIZE_COMPARE_PATTERN.matcher(text.toLowerCase(Locale.ROOT)).replaceAll("");
    }

    private static String takeFirstCleanSentences(String text, int maxLen) {
        String[] parts = SENTENCE_SPLIT_PATTERN.split(text);
        StringBuilder sb = new StringBuilder();
        for (String part : parts) {
            String trimmed = part.trim();
            if (trimmed.isEmpty()) continue;
            if (sb.isEmpty()) {
                sb.append(trimmed);
                if (sb.length() >= 50) {
                    break;
                }
            } else if (sb.length() + 1 + trimmed.length() <= maxLen) {
                sb.append(' ').append(trimmed);
                break;
            } else {
                break;
            }
        }
        String selected = sb.isEmpty() ? text : sb.toString();
        if (selected.length() <= maxLen) {
            return selected;
        }
        int cut = selected.lastIndexOf(' ', maxLen - 3);
        if (cut < maxLen / 2) {
            cut = maxLen - 3;
        }
        return selected.substring(0, cut).trim() + "...";
    }

    private List<String> buildHighlights(ItemEntity item,
                                         Map<String, Object> meta,
                                         int stars,
                                         int hnPoints,
                                         int upvotes,
                                         List<String> detectedFiles,
                                         SecurityReport securityReport,
                                         boolean isLikelyPrFluff,
                                         boolean frontierLaunch,
                                         boolean benchmarkReview) {
        List<String> highlights = new ArrayList<>();
        highlights.add("Provenance classified as " + item.getProvenance() + " (" + item.getContentType() + ").");
        if (frontierLaunch) {
            highlights.add("Official frontier model launch or flagship release signal.");
        } else if (benchmarkReview) {
            highlights.add("Hands-on engineering evaluation with concrete benchmark, speed, or cost-per-task metrics.");
        }
        if (stars > 0) {
            String lang = String.valueOf(meta.getOrDefault("language", "multi-language"));
            highlights.add(String.format("GitHub traction: %,d stars%s.",
                    stars, lang.isBlank() ? "" : " · Primary language: " + lang));
        }
        if (hnPoints > 0) {
            highlights.add(String.format("Community traction: %d Hacker News points (%d comments).",
                    hnPoints, toInt(meta.get("hn_comments"))));
        }
        if (upvotes > 0) {
            String arxivId = meta.get("arxivId") != null ? String.valueOf(meta.get("arxivId")) : "";
            highlights.add(String.format("Hugging Face Daily Papers traction: %d upvotes%s.",
                    upvotes, arxivId.isBlank() ? "" : " · arXiv:" + arxivId));
        }
        if (meta.get("githubRepo") != null && !String.valueOf(meta.get("githubRepo")).isBlank()) {
            highlights.add("Includes public code repository: " + meta.get("githubRepo") + ".");
        }
        if (isLikelyPrFluff) {
            highlights.add("Down-ranked as likely corporate PR, marketing, or event-only announcement with low technical depth.");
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

    private List<String> inferTags(ItemEntity item,
                                   Map<String, Object> meta,
                                   SecurityReport securityReport,
                                   boolean frontierLaunch,
                                   boolean benchmarkReview) {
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
        if (corpus.contains("system card")) tags.add("system-card");
        if (corpus.contains("technical report")) tags.add("technical-report");
        if (corpus.contains("benchmark") || benchmarkReview) tags.add("benchmarks");
        if (frontierLaunch) tags.add("model-launch");
        if (meta.containsKey("arxivId") || toInt(meta.get("upvotes")) > 0) tags.add("paper");
        if (securityReport.isHasSkillMd()) tags.add("skill-md");
        String lang = String.valueOf(meta.getOrDefault("language", "")).toLowerCase(Locale.ROOT).trim();
        if (!lang.isBlank() && !lang.equals("null")) tags.add(lang);
        return new ArrayList<>(tags).subList(0, Math.min(tags.size(), 5));
    }

    private String buildFitScenarios(ItemEntity item, SecurityReport securityReport, boolean isLikelyPrFluff) {
        if ("high".equalsIgnoreCase(securityReport.getRiskLevel())) {
            return "Inspect in an isolated sandbox first — automated security rules flagged potentially dangerous commands or prompt-injection patterns.";
        }
        if (isLikelyPrFluff) {
            return "Likely non-technical corporate PR or event news — safe to skip unless tracking organizational announcements.";
        }
        return switch (item.getContentType() == null ? "article" : item.getContentType().toLowerCase(Locale.ROOT)) {
            case "skill" -> "Teams adopting portable Agent Skills (SKILL.md) who want auditable tool instructions before enabling them in coding agents.";
            case "harness" -> "Engineers designing agent runtimes, MCP tool servers, sandboxes, or reliable multi-step execution harnesses.";
            case "agent" -> "Developers evaluating autonomous coding agents, workflow orchestration loops, and human-in-the-loop ergonomics.";
            case "repo" -> "Builders studying clean OSS system architecture, developer UX, or self-hostable infrastructure patterns.";
            default -> "Engineers staying sharp on production LLM engineering, evals, context design, and practical AI architecture.";
        };
    }

    private String buildSignalCorpus(ItemEntity item) {
        String title = item.getTitle() != null ? item.getTitle() : "";
        String summary = item.getRawSummary() != null ? item.getRawSummary() : "";
        String content = item.getRawContent() != null ? item.getRawContent() : "";
        if (content.length() > 4500) {
            content = content.substring(0, 4500);
        }
        return (title + " " + summary + " " + content).toLowerCase(Locale.ROOT);
    }

    private int countDistinctMatches(String corpus, List<String> markers) {
        int count = 0;
        for (String marker : markers) {
            if (corpus.contains(marker)) {
                count++;
            }
        }
        return count;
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

    static boolean containsChinese(String text) {
        return text != null && CJK_PATTERN.matcher(text).find();
    }

    static String cleanHeadline(String rawTitle) {
        if (rawTitle == null || rawTitle.isBlank()) {
            return "";
        }
        return rawTitle.replaceAll("\\s+", " ").trim();
    }

    private static String readStringField(JsonNode node, String... fieldNames) {
        if (node == null || node.isNull()) {
            return "";
        }
        for (String name : fieldNames) {
            if (node.hasNonNull(name)) {
                String value = node.path(name).asText("").trim();
                if (!value.isBlank()) {
                    return value;
                }
            }
        }
        return "";
    }

    private static List<String> readStringArrayField(JsonNode node, int maxItems, String... fieldNames) {
        if (node == null || node.isNull()) {
            return new ArrayList<>();
        }
        for (String name : fieldNames) {
            JsonNode arr = node.path(name);
            if (arr.isArray()) {
                List<String> result = new ArrayList<>();
                for (JsonNode item : arr) {
                    String text = item.asText("").trim();
                    if (!text.isBlank()) {
                        result.add(text);
                        if (result.size() >= maxItems) {
                            break;
                        }
                    }
                }
                if (!result.isEmpty()) {
                    return result;
                }
            }
        }
        return new ArrayList<>();
    }
}
