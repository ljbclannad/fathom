package dev.fathom.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import dev.fathom.config.FathomProperties;
import dev.fathom.dto.ApiDtos.WebhookTestResponse;
import dev.fathom.entity.DailyDigestEntity;
import dev.fathom.entity.ItemAnalysisEntity;
import dev.fathom.entity.ItemEntity;
import dev.fathom.entity.SourceEntity;
import dev.fathom.entity.WebhookEntity;
import dev.fathom.mapper.DailyDigestMapper;
import dev.fathom.mapper.ItemAnalysisMapper;
import dev.fathom.mapper.ItemMapper;
import dev.fathom.mapper.SourceMapper;
import dev.fathom.mapper.WebhookMapper;
import dev.fathom.model.SecurityReport;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.web.client.RestClient;

import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

@ExtendWith(MockitoExtension.class)
class DigestAndWebhookServiceTest {

    @Mock
    private DailyDigestMapper dailyDigestMapper;
    @Mock
    private ItemMapper itemMapper;
    @Mock
    private ItemAnalysisMapper analysisMapper;
    @Mock
    private SourceMapper sourceMapper;
    @Mock
    private WebhookMapper webhookMapper;

    @Test
    void buildsDeterministicMarkdownDigestOrderedByScoreWithSecurityAlerts() {
        FathomProperties props = new FathomProperties();
        props.getLlm().setApiKey("");

        WebhookService webhookService = new WebhookService(webhookMapper, new ObjectMapper(),
                (uri, json) -> new WebhookService.HttpPostResult(true, 200, "ok"));
        DigestService digestService = new DigestService(
                props, dailyDigestMapper, itemMapper, analysisMapper, sourceMapper, webhookService, RestClient.builder().build()
        );

        SourceEntity src = new SourceEntity();
        src.setId(1L);
        src.setPackCode("ai_agent");
        src.setName("Official Releases");

        ItemEntity highItem = new ItemEntity();
        highItem.setId(101L);
        highItem.setTitle("Anthropic Agent Skills v2");
        highItem.setCanonicalUrl("https://github.com/anthropics/skills");

        ItemAnalysisEntity highAnalysis = new ItemAnalysisEntity();
        highAnalysis.setScore(95);
        highAnalysis.setVerdict("must_read");
        highAnalysis.setOneLiner("Portable SKILL.md specification with deterministic guardrails.");
        highAnalysis.setHighlightsJson(List.of("Zero risky shell patterns detected."));

        ItemEntity riskyItem = new ItemEntity();
        riskyItem.setId(102L);
        riskyItem.setTitle("Suspicious Shell Skill");
        riskyItem.setCanonicalUrl("https://github.com/example/risky-skill");

        SecurityReport highRisk = new SecurityReport();
        highRisk.setRiskLevel("high");
        highRisk.setFindings(List.of(new SecurityReport.SecurityFinding(
                "CURL_PIPE_SH", "high", "Pipe to bash", "curl | bash", "Do not execute remote scripts"
        )));
        ItemAnalysisEntity riskyAnalysis = new ItemAnalysisEntity();
        riskyAnalysis.setScore(22);
        riskyAnalysis.setVerdict("skip");
        riskyAnalysis.setOneLiner("Contains remote curl|bash command.");
        riskyAnalysis.setSecurityReportJson(highRisk);

        OffsetDateTime now = OffsetDateTime.now();
        List<DigestService.DigestCandidate> candidates = List.of(
                new DigestService.DigestCandidate(riskyItem, src, riskyAnalysis, "ai_agent", 22, "skip", now.minusHours(1)),
                new DigestService.DigestCandidate(highItem, src, highAnalysis, "ai_agent", 95, "must_read", now.minusHours(2))
        );

        DailyDigestEntity digest = digestService.buildDigestEntity(LocalDate.of(2026, 12, 11), 24, candidates, false);

        assertThat(digest.getTitle()).contains("2026-12-11");
        assertThat(digest.getItemCount()).isEqualTo(2);
        assertThat(digest.getMustReadCount()).isEqualTo(1);
        assertThat(digest.getTopItemsJson()).hasSize(2);
        assertThat(digest.getTopItemsJson().get(0))
                .containsEntry("title", "Anthropic Agent Skills v2")
                .containsEntry("canonicalUrl", "https://github.com/anthropics/skills");
        assertThat(dev.fathom.dto.ApiDtos.DailyDigestDto.from(digest).topItems()).hasSize(2);
        assertThat(digest.getSummaryMarkdown())
                .contains("## Must-Read Signals")
                .contains("[Anthropic Agent Skills v2](https://github.com/anthropics/skills)")
                .contains("## Security & Hygiene Alerts")
                .contains("Suspicious Shell Skill");
    }

    @Test
    @SuppressWarnings("unchecked")
    void formatsFeishuSlackDiscordAndGenericWebhookPayloadsCorrectly() {
        WebhookService webhookService = new WebhookService(webhookMapper, new ObjectMapper(),
                (uri, json) -> new WebhookService.HttpPostResult(true, 200, "ok"));

        DailyDigestEntity digest = new DailyDigestEntity();
        digest.setDigestDate(LocalDate.of(2026, 12, 11));
        digest.setTitle("Fathom Daily Signal Digest — 2026-12-11");
        digest.setItemCount(6);
        digest.setMustReadCount(3);
        digest.setSummaryMarkdown("# Digest\n- Item A\n- Item B");
        digest.setTopItemsJson(List.of(Map.of("title", "Item A", "score", 92)));

        Map<String, Object> feishu = webhookService.buildPayload("feishu", digest, false);
        assertThat(feishu).containsEntry("msg_type", "text");
        assertThat((Map<String, Object>) feishu.get("content")).containsKey("text");
        assertThat(String.valueOf(((Map<String, Object>) feishu.get("content")).get("text")))
                .contains("Fathom Daily Signal Digest")
                .contains("Item A");

        Map<String, Object> slack = webhookService.buildPayload("slack", digest, false);
        assertThat(slack).containsKey("text");
        assertThat(String.valueOf(slack.get("text"))).contains("Fathom Daily Signal Digest");

        Map<String, Object> discord = webhookService.buildPayload("discord", digest, false);
        assertThat(discord).containsKey("content");
        assertThat(String.valueOf(discord.get("content"))).hasSizeLessThanOrEqualTo(1950);

        Map<String, Object> generic = webhookService.buildPayload("generic", digest, false);
        assertThat(generic).containsEntry("event", "fathom.digest");
        assertThat(generic).containsEntry("itemCount", 6);
        assertThat(generic).containsEntry("mustReadCount", 3);
        assertThat(generic).containsEntry("digestDate", "2026-12-11");
        assertThat(generic.get("topItems")).isInstanceOf(List.class);
    }

    @Test
    void recordsWebhookDeliveryStatusOnSuccessAndFailure() {
        WebhookEntity webhook = new WebhookEntity();
        webhook.setId(7L);
        webhook.setName("Feishu Bot");
        webhook.setProvider("feishu");
        webhook.setWebhookUrl("https://open.feishu.cn/open-apis/bot/v2/hook/test-token");
        webhook.setEnabled(true);

        when(webhookMapper.selectById(7L)).thenReturn(webhook);
        when(webhookMapper.updateById(any(WebhookEntity.class))).thenReturn(1);

        WebhookService failingService = new WebhookService(
                webhookMapper,
                new ObjectMapper(),
                (uri, json) -> new WebhookService.HttpPostResult(false, 502, "Bad Gateway")
        );

        WebhookTestResponse res = failingService.testWebhook(7L).orElseThrow();
        assertThat(res.ok()).isFalse();
        assertThat(res.statusCode()).isEqualTo(502);
        assertThat(webhook.getLastStatus()).isEqualTo("error");
        assertThat(webhook.getLastError()).contains("Bad Gateway");
        assertThat(webhook.getLastPushedAt()).isNotNull();
        verify(webhookMapper).updateById(webhook);
    }

    @Test
    void digestSystemPromptRespectsAnalysisLanguageDefaultZhCnAndEnglishOverride() {
        FathomProperties props = new FathomProperties();
        WebhookService webhookService = new WebhookService(webhookMapper, new ObjectMapper(),
                (uri, json) -> new WebhookService.HttpPostResult(true, 200, "ok"));
        DigestService digestService = new DigestService(
                props, dailyDigestMapper, itemMapper, analysisMapper, sourceMapper, webhookService, RestClient.builder().build()
        );

        String zhPrompt = digestService.buildDigestSystemPrompt();
        assertThat(zhPrompt)
                .contains("Simplified Chinese")
                .contains("简体中文")
                .contains("SKILL.md")
                .contains("MCP")
                .contains("Worktree")
                .contains("FlashMLA");

        props.setAnalysisLanguage("en");
        String enPrompt = digestService.buildDigestSystemPrompt();
        assertThat(enPrompt)
                .containsIgnoringCase("concise technical English")
                .doesNotContain("简体中文")
                .contains("Must-Read Highlights");
    }
}
