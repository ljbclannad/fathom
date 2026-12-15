package dev.fathom.service;

import dev.fathom.auth.AuthContext;
import dev.fathom.auth.AuthenticatedUser;
import dev.fathom.controller.DigestController;
import dev.fathom.dto.ApiDtos.ItemCardDto;
import dev.fathom.dto.ApiDtos.WeeklyPackCountDto;
import dev.fathom.dto.ApiDtos.WeeklyTopDto;
import dev.fathom.entity.ItemAnalysisEntity;
import dev.fathom.entity.ItemEntity;
import dev.fathom.entity.SourceEntity;
import dev.fathom.entity.UserNoteEntity;
import dev.fathom.mapper.ItemAnalysisMapper;
import dev.fathom.mapper.ItemMapper;
import dev.fathom.mapper.SourceMapper;
import dev.fathom.mapper.UserNoteMapper;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.http.HttpHeaders;
import org.springframework.http.ResponseEntity;
import org.springframework.mock.web.MockHttpServletRequest;

import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

@ExtendWith(MockitoExtension.class)
class WeeklyTopTest {

    @Mock
    private SourceMapper sourceMapper;
    @Mock
    private ItemMapper itemMapper;
    @Mock
    private ItemAnalysisMapper analysisMapper;
    @Mock
    private UserNoteMapper noteMapper;
    @Mock
    private DigestService digestService;

    @Test
    void deduplicatesByRepoExcludesSkipComputesWindowStatsAndPreservesBilingualFields() {
        FathomQueryService service = new FathomQueryService(sourceMapper, itemMapper, analysisMapper, noteMapper);

        SourceEntity agentSrc = new SourceEntity();
        agentSrc.setId(1L);
        agentSrc.setPackCode("ai_agent");
        agentSrc.setName("Releases: anthropics/claude-code");

        SourceEntity engSrc = new SourceEntity();
        engSrc.setId(2L);
        engSrc.setPackCode("ai_engineering");
        engSrc.setName("Anthropic Engineering");

        OffsetDateTime now = OffsetDateTime.now(ZoneOffset.UTC);

        // Two releases from the same GitHub repo -> must collapse to single highest-scored slot (102)
        ItemEntity claudeOlderRelease = new ItemEntity();
        claudeOlderRelease.setId(101L);
        claudeOlderRelease.setSourceId(1L);
        claudeOlderRelease.setTitle("claude-code v1.0.10");
        claudeOlderRelease.setCanonicalUrl("https://github.com/anthropics/claude-code/releases/tag/v1.0.10");
        claudeOlderRelease.setContentType("release");
        claudeOlderRelease.setProvenance("official");
        claudeOlderRelease.setMetadataJson(Map.of("repo_full_name", "anthropics/claude-code", "stars", 32000));
        claudeOlderRelease.setPublishedAt(now.minusDays(2));
        claudeOlderRelease.setFetchedAt(now.minusDays(2));

        ItemEntity claudeTopRelease = new ItemEntity();
        claudeTopRelease.setId(102L);
        claudeTopRelease.setSourceId(1L);
        claudeTopRelease.setTitle("claude-code v1.0.12");
        claudeTopRelease.setCanonicalUrl("https://github.com/Anthropics/Claude-Code/releases/tag/v1.0.12");
        claudeTopRelease.setContentType("release");
        claudeTopRelease.setProvenance("official");
        claudeTopRelease.setMetadataJson(Map.of("repo_full_name", "Anthropics/Claude-Code", "stars", 32500));
        claudeTopRelease.setPublishedAt(now.minusHours(8));
        claudeTopRelease.setFetchedAt(now.minusHours(8));

        // High-scoring engineering article with bilingual analysis
        ItemEntity engArticle = new ItemEntity();
        engArticle.setId(103L);
        engArticle.setSourceId(2L);
        engArticle.setTitle("Building Effective Context Harnesses");
        engArticle.setCanonicalUrl("https://www.anthropic.com/engineering/context-harnesses?utm_source=hn");
        engArticle.setContentType("article");
        engArticle.setProvenance("engineering_blog");
        engArticle.setPublishedAt(now.minusDays(1));
        engArticle.setFetchedAt(now.minusDays(1));

        // Duplicate canonical URL (same article with different tracking param/trailing slash) -> must deduplicate
        ItemEntity engArticleDup = new ItemEntity();
        engArticleDup.setId(104L);
        engArticleDup.setSourceId(2L);
        engArticleDup.setTitle("Building Effective Context Harnesses (Mirror)");
        engArticleDup.setCanonicalUrl("https://www.anthropic.com/engineering/context-harnesses/");
        engArticleDup.setContentType("article");
        engArticleDup.setProvenance("community");
        engArticleDup.setPublishedAt(now.minusDays(1).minusHours(2));
        engArticleDup.setFetchedAt(now.minusDays(1));

        // Skip item within window -> counted in totalSignals & analyzedCount, excluded from items & packBreakdown
        ItemEntity skipItem = new ItemEntity();
        skipItem.setId(105L);
        skipItem.setSourceId(1L);
        skipItem.setTitle("Generic Marketing Press Release");
        skipItem.setCanonicalUrl("https://example.com/pr-fluff");
        skipItem.setContentType("article");
        skipItem.setProvenance("community");
        skipItem.setPublishedAt(now.minusHours(5));
        skipItem.setFetchedAt(now.minusHours(5));

        // Out-of-window item (15 days old) -> excluded completely for days=7
        ItemEntity staleItem = new ItemEntity();
        staleItem.setId(106L);
        staleItem.setSourceId(2L);
        staleItem.setTitle("Old Benchmark Post");
        staleItem.setCanonicalUrl("https://example.com/old-post");
        staleItem.setPublishedAt(now.minusDays(15));
        staleItem.setFetchedAt(now.minusDays(15));

        ItemAnalysisEntity a101 = new ItemAnalysisEntity();
        a101.setItemId(101L);
        a101.setVerdict("skim");
        a101.setScore(82); // score >= 80 counts toward mustReadCount
        a101.setOneLiner("Minor patch release.");

        ItemAnalysisEntity a102 = new ItemAnalysisEntity();
        a102.setItemId(102L);
        a102.setVerdict("must_read");
        a102.setScore(96);
        a102.setOneLiner("Claude Code v1.0.12 引入并行 Worktree 与原生 MCP 沙箱。");
        a102.setTitleZh("Claude Code v1.0.12 发布：原生支持 Worktree 与 MCP 沙箱");
        a102.setTitleEn("Claude Code v1.0.12 Adds Native Worktree & MCP Sandbox");
        a102.setSummaryZh("引入并行 Git Worktree 隔离与更严格的 MCP 工具权限边界。");
        a102.setSummaryEn("Introduces parallel Git worktrees and stricter MCP tool boundaries.");
        a102.setHighlightsZhJson(List.of("原生 Worktree 隔离执行", "MCP 工具权限审计"));
        a102.setHighlightsEnJson(List.of("Native Worktree isolation", "MCP permission auditing"));
        a102.setHighlightsJson(List.of("原生 Worktree 隔离执行", "MCP 工具权限审计"));
        a102.setTagsJson(List.of("claude-code", "mcp"));

        ItemAnalysisEntity a103 = new ItemAnalysisEntity();
        a103.setItemId(103L);
        a103.setVerdict("must_read");
        a103.setScore(91);
        a103.setOneLiner("深入拆解生产级 Agent 上下文预算与评测基线。");
        a103.setTitleZh("构建高效 Agent 上下文编排 Harness 指南");
        a103.setTitleEn("Building Effective Context Harnesses");
        a103.setSummaryZh("系统总结上下文压缩、工具路由与确定性评测方法。");
        a103.setSummaryEn("Systematic guide to context compaction, tool routing, and deterministic evals.");
        a103.setHighlightsZhJson(List.of("确定性评测闭环"));
        a103.setHighlightsEnJson(List.of("Deterministic eval loops"));

        ItemAnalysisEntity a104 = new ItemAnalysisEntity();
        a104.setItemId(104L);
        a104.setVerdict("skim");
        a104.setScore(70);
        a104.setOneLiner("Mirror summary.");

        ItemAnalysisEntity a105 = new ItemAnalysisEntity();
        a105.setItemId(105L);
        a105.setVerdict("skip");
        a105.setScore(18);
        a105.setOneLiner("Low-signal PR.");

        ItemAnalysisEntity a106 = new ItemAnalysisEntity();
        a106.setItemId(106L);
        a106.setVerdict("must_read");
        a106.setScore(99);
        a106.setOneLiner("Old high-score item.");

        when(sourceMapper.selectList(any())).thenReturn(List.of(agentSrc, engSrc));
        when(itemMapper.selectList(any())).thenReturn(List.of(
                claudeOlderRelease, claudeTopRelease, engArticle, engArticleDup, skipItem, staleItem
        ));
        when(analysisMapper.selectList(any())).thenReturn(List.of(a101, a102, a103, a104, a105, a106));

        WeeklyTopDto weekly = service.getWeeklyTop(7, 10, null, null);

        assertThat(weekly.days()).isEqualTo(7);
        assertThat(weekly.limit()).isEqualTo(10);
        assertThat(weekly.pack()).isNull();
        assertThat(weekly.weekEnd()).isEqualTo(weekly.generatedAt());
        assertThat(weekly.weekStart()).isEqualTo(weekly.weekEnd().minusDays(7));
        // 5 items in the 7-day window (101, 102, 103, 104, 105); 106 is 15 days old
        assertThat(weekly.totalSignals()).isEqualTo(5L);
        assertThat(weekly.analyzedCount()).isEqualTo(5L);
        // 101 (score 82), 102 (must_read/96), 103 (must_read/91) -> 3
        assertThat(weekly.mustReadCount()).isEqualTo(3L);
        // Non-skip items in window: ai_agent has 2 (101, 102), ai_engineering has 2 (103, 104); ordered count DESC, pack ASC
        assertThat(weekly.packBreakdown()).containsExactly(
                new WeeklyPackCountDto("ai_agent", 2L),
                new WeeklyPackCountDto("ai_engineering", 2L)
        );
        // Deduplicated Top items: 102 (claude-code v1.0.12, score 96) and 103 (context-harnesses, score 91)
        assertThat(weekly.items()).extracting(ItemCardDto::id).containsExactly(102L, 103L);

        ItemCardDto topCard = weekly.items().get(0);
        assertThat(topCard.titleZh()).isEqualTo("Claude Code v1.0.12 发布：原生支持 Worktree 与 MCP 沙箱");
        assertThat(topCard.titleEn()).isEqualTo("Claude Code v1.0.12 Adds Native Worktree & MCP Sandbox");
        assertThat(topCard.summaryZh()).contains("Worktree");
        assertThat(topCard.summaryEn()).contains("MCP tool boundaries");
        assertThat(topCard.highlightsZh()).containsExactly("原生 Worktree 隔离执行", "MCP 工具权限审计");
        assertThat(topCard.highlightsEn()).containsExactly("Native Worktree isolation", "MCP permission auditing");
        assertThat(topCard.note().isBookmarked()).isFalse();
        assertThat(topCard.note().noteMarkdown()).isNull();

        verifyNoInteractions(noteMapper);

        // Pack-scoped query scopes counts, breakdown, and items to ai_engineering only
        WeeklyTopDto engWeekly = service.getWeeklyTop(7, 10, "ai_engineering", null);
        assertThat(engWeekly.pack()).isEqualTo("ai_engineering");
        assertThat(engWeekly.totalSignals()).isEqualTo(2L);
        assertThat(engWeekly.mustReadCount()).isEqualTo(1L);
        assertThat(engWeekly.packBreakdown()).containsExactly(new WeeklyPackCountDto("ai_engineering", 2L));
        assertThat(engWeekly.items()).extracting(ItemCardDto::id).containsExactly(103L);
    }

    @Test
    void clampsDaysAndLimitAndSetsPublicOrPrivateCacheControlInDigestController() {
        assertThat(FathomQueryService.normalizeWeeklyDays((Integer) null)).isEqualTo(7);
        assertThat(FathomQueryService.normalizeWeeklyDays("invalid")).isEqualTo(7);
        assertThat(FathomQueryService.normalizeWeeklyDays(0)).isEqualTo(1);
        assertThat(FathomQueryService.normalizeWeeklyDays(-5)).isEqualTo(1);
        assertThat(FathomQueryService.normalizeWeeklyDays(90)).isEqualTo(30);

        assertThat(FathomQueryService.normalizeWeeklyLimit((Integer) null)).isEqualTo(10);
        assertThat(FathomQueryService.normalizeWeeklyLimit("bad")).isEqualTo(10);
        assertThat(FathomQueryService.normalizeWeeklyLimit(0)).isEqualTo(1);
        assertThat(FathomQueryService.normalizeWeeklyLimit(50)).isEqualTo(20);

        assertThat(FathomQueryService.normalizeWeeklyPack(null)).isNull();
        assertThat(FathomQueryService.normalizeWeeklyPack("  all  ")).isNull();
        assertThat(FathomQueryService.normalizeWeeklyPack(" ai_agent ")).isEqualTo("ai_agent");

        FathomQueryService queryService = new FathomQueryService(sourceMapper, itemMapper, analysisMapper, noteMapper);
        DigestController controller = new DigestController(digestService, queryService);

        SourceEntity src = new SourceEntity();
        src.setId(1L);
        src.setPackCode("ai_agent");
        src.setName("Agent Radar");

        ItemEntity item = new ItemEntity();
        item.setId(201L);
        item.setSourceId(1L);
        item.setTitle("Weekly Signal");
        item.setCanonicalUrl("https://github.com/acme/agent-kit");
        item.setPublishedAt(OffsetDateTime.now(ZoneOffset.UTC).minusHours(2));

        ItemAnalysisEntity analysis = new ItemAnalysisEntity();
        analysis.setItemId(201L);
        analysis.setVerdict("must_read");
        analysis.setScore(90);

        UserNoteEntity userNote = new UserNoteEntity();
        userNote.setUserId(42L);
        userNote.setItemId(201L);
        userNote.setIsBookmarked(true);
        userNote.setIsRead(true);
        userNote.setNoteMarkdown("Saved for Monday review");

        when(sourceMapper.selectList(any())).thenReturn(List.of(src));
        when(itemMapper.selectList(any())).thenReturn(List.of(item));
        when(analysisMapper.selectList(any())).thenReturn(List.of(analysis));

        // 1. Anonymous request -> clamped params, public cache-control, no user note leak
        MockHttpServletRequest anonReq = new MockHttpServletRequest("GET", "/api/digests/weekly");
        ResponseEntity<WeeklyTopDto> anonRes = controller.getWeeklyTop("99", "0", "all", anonReq);
        assertThat(anonRes.getStatusCode().value()).isEqualTo(200);
        assertThat(anonRes.getHeaders().getFirst(HttpHeaders.CACHE_CONTROL)).isEqualTo("public, max-age=300");
        assertThat(anonRes.getBody()).isNotNull();
        assertThat(anonRes.getBody().days()).isEqualTo(30);
        assertThat(anonRes.getBody().limit()).isEqualTo(1);
        assertThat(anonRes.getBody().pack()).isNull();
        assertThat(anonRes.getBody().items()).hasSize(1);
        assertThat(anonRes.getBody().items().get(0).note().isBookmarked()).isFalse();
        verifyNoInteractions(noteMapper);

        // 2. Authenticated request -> private no-store cache-control, user note populated
        when(noteMapper.selectList(any())).thenReturn(List.of(userNote));
        MockHttpServletRequest authReq = new MockHttpServletRequest("GET", "/api/digests/weekly");
        authReq.setAttribute(AuthContext.USER_ATTR, new AuthenticatedUser(42L, "alice", "Alice", null, "USER"));
        ResponseEntity<WeeklyTopDto> authRes = controller.getWeeklyTop("7", "10", null, authReq);
        assertThat(authRes.getStatusCode().value()).isEqualTo(200);
        assertThat(authRes.getHeaders().getFirst(HttpHeaders.CACHE_CONTROL)).isEqualTo("private, no-store");
        assertThat(authRes.getBody()).isNotNull();
        assertThat(authRes.getBody().items().get(0).note().isBookmarked()).isTrue();
        assertThat(authRes.getBody().items().get(0).note().noteMarkdown()).isEqualTo("Saved for Monday review");
    }
}
