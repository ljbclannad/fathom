package dev.fathom.service;

import dev.fathom.dto.ApiDtos.AnalysisDto;
import dev.fathom.dto.ApiDtos.ItemCardDto;
import dev.fathom.dto.ApiDtos.ItemDetailDto;
import dev.fathom.dto.ApiDtos.NoteDto;
import dev.fathom.dto.ApiDtos.RelatedSignalDto;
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

import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Optional;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

@ExtendWith(MockitoExtension.class)
class EventClusteringTest {

    @Mock
    private SourceMapper sourceMapper;
    @Mock
    private ItemMapper itemMapper;
    @Mock
    private ItemAnalysisMapper analysisMapper;
    @Mock
    private UserNoteMapper noteMapper;

    @Test
    void extractsDeterministicEventKeysAcrossArxivGithubAndNormalizedUrls() {
        // Priority 1: ArXiv & HF Papers (strips v1/v2 version suffix)
        assertThat(EventClustering.extractEventKey("https://arxiv.org/abs/2501.12345v1", Map.of()))
                .isEqualTo("arxiv:2501.12345");
        assertThat(EventClustering.extractEventKey("https://arxiv.org/pdf/2501.12345v2.pdf", Map.of()))
                .isEqualTo("arxiv:2501.12345");
        assertThat(EventClustering.extractEventKey("https://arxiv.org/html/2501.12345", Map.of()))
                .isEqualTo("arxiv:2501.12345");
        assertThat(EventClustering.extractEventKey("https://huggingface.co/papers/2501.12345", Map.of()))
                .isEqualTo("arxiv:2501.12345");
        assertThat(EventClustering.extractEventKey(
                "https://news.ycombinator.com/item?id=44001",
                Map.of("external_url", "https://arxiv.org/abs/2501.12345v3")
        )).isEqualTo("arxiv:2501.12345");
        assertThat(EventClustering.extractEventKey(
                "https://example.com/paper-review",
                Map.of("arxiv_id", "2501.12345v1")
        )).isEqualTo("arxiv:2501.12345");
        assertThat(EventClustering.extractEventKey(
                "https://huggingface.co/papers/2501.12345",
                Map.of("arxivId", "2501.12345", "githubRepo", "https://github.com/org/repo")
        )).isEqualTo("arxiv:2501.12345");

        // Priority 2: GitHub repo identity (repo root, .git, releases, external_url, story_url, repo_full_name)
        assertThat(EventClustering.extractEventKey("https://github.com/StablyAI/Orca", Map.of()))
                .isEqualTo("repo:stablyai/orca");
        assertThat(EventClustering.extractEventKey("https://www.github.com/stablyai/orca.git", Map.of()))
                .isEqualTo("repo:stablyai/orca");
        assertThat(EventClustering.extractEventKey("https://github.com/stablyai/orca/releases/tag/v1.4.0", Map.of()))
                .isEqualTo("repo:stablyai/orca");
        assertThat(EventClustering.extractEventKey(
                "https://news.ycombinator.com/item?id=44002",
                Map.of("external_url", "https://github.com/StablyAI/Orca/")
        )).isEqualTo("repo:stablyai/orca");
        assertThat(EventClustering.extractEventKey(
                "https://lobste.rs/s/xyz123/orca",
                Map.of("story_url", "https://github.com/stablyai/orca/tree/main")
        )).isEqualTo("repo:stablyai/orca");
        assertThat(EventClustering.extractEventKey(
                "https://example.com/launch",
                Map.of("repo_full_name", "StablyAI/Orca")
        )).isEqualTo("repo:stablyai/orca");

        // Non-repo GitHub paths MUST NOT be classified as repo:*
        assertThat(EventClustering.extractEventKey("https://github.com/topics/mcp-server", Map.of()))
                .isEqualTo("url:github.com/topics/mcp-server");
        assertThat(EventClustering.extractEventKey("https://github.com/trending/rust", Map.of()))
                .isEqualTo("url:github.com/trending/rust");
        assertThat(EventClustering.extractEventKey("https://github.com/search?q=mcp&utm_source=hn", Map.of()))
                .isEqualTo("url:github.com/search?q=mcp");
        assertThat(EventClustering.extractEventKey("https://github.com/orgs/anthropics/repositories", Map.of()))
                .isEqualTo("url:github.com/orgs/anthropics/repositories");
        assertThat(EventClustering.extractEventKey("https://github.com/settings/tokens", Map.of()))
                .isEqualTo("url:github.com/settings/tokens");

        // Priority 3: Normalized canonical URL (host lowercase, strip www, hash, trailing slash, tracking params, sorted query)
        assertThat(EventClustering.extractEventKey(
                "https://www.OpenAI.com/index/introducing-codex/?utm_source=hn&utm_medium=social&ref=featured&source=rss&fbclid=aaa&gclid=bbb&s=09#top",
                Map.of()
        )).isEqualTo("url:openai.com/index/introducing-codex");
        assertThat(EventClustering.extractEventKey(
                "http://openai.com/index/introducing-codex",
                Map.of()
        )).isEqualTo("url:openai.com/index/introducing-codex");
        assertThat(EventClustering.extractEventKey(
                "https://example.com/post?b=2&utm_campaign=launch&a=1",
                Map.of()
        )).isEqualTo("url:example.com/post?a=1&b=2");

        // HN discussion-only URLs without external_url remain distinct; with external_url cluster with the blog
        assertThat(EventClustering.extractEventKey("https://news.ycombinator.com/item?id=1001", Map.of()))
                .isEqualTo("url:news.ycombinator.com/item?id=1001");
        assertThat(EventClustering.extractEventKey("https://news.ycombinator.com/item?id=1002", Map.of()))
                .isEqualTo("url:news.ycombinator.com/item?id=1002");
        assertThat(EventClustering.extractEventKey(
                "https://news.ycombinator.com/item?id=1003",
                Map.of("external_url", "https://www.openai.com/index/introducing-codex/?ref=hn")
        )).isEqualTo("url:openai.com/index/introducing-codex");
    }

    @Test
    void mergesThreeDistinctSourcesWithResonanceBoostCappedAt98AndPopulatesRelatedSignals() {
        OffsetDateTime now = OffsetDateTime.parse("2026-12-14T12:00:00Z");

        ItemCardDto githubRadar = card(
                101L, 10L, "GitHub Radar: Worktree Coding Agents", "github_radar",
                "https://github.com/stablyai/orca",
                "stablyai/orca", "Orca 多智能体 Worktree IDE", "面向多 Agent 并行的工作区",
                Map.of("repo_full_name", "stablyai/orca", "stars", 2400),
                "must_read", 95, now.minusHours(2)
        );
        ItemCardDto showHn = card(
                102L, 35L, "Show HN: Git Worktree & Agent Workspaces", "show_hn",
                "https://news.ycombinator.com/item?id=42999",
                "Show HN: Orca – Parallel Agent Worktrees", "Show HN：Orca 并行 Agent 工作区", "HN 热议",
                Map.of("external_url", "https://github.com/stablyai/orca"),
                "must_read", 84, now.minusHours(1)
        );
        ItemCardDto lobsters = card(
                103L, 42L, "Lobsters: Show (Indie DevTools & Projects)", "community",
                "https://github.com/StablyAI/Orca/releases/tag/v0.9.0",
                "Orca v0.9.0", null, null,
                Map.of(),
                "skim", 76, now.minusHours(3)
        );

        List<ItemCardDto> clustered = EventClustering.clusterItems(List.of(lobsters, showHn, githubRadar));
        assertThat(clustered).hasSize(1);

        ItemCardDto primary = clustered.get(0);
        assertThat(primary.id()).isEqualTo(101L);
        assertThat(primary.eventKey()).isEqualTo("repo:stablyai/orca");
        assertThat(primary.resonanceCount()).isEqualTo(3);
        assertThat(primary.resonanceBoost()).isEqualTo(6);
        assertThat(primary.analysis().score()).isEqualTo(98); // 95 + 6 capped at 98
        assertThat(primary.analysis().verdict()).isEqualTo("must_read");

        assertThat(primary.relatedSignals()).hasSize(2);
        assertThat(primary.relatedSignals()).extracting(RelatedSignalDto::id).containsExactly(102L, 103L);
        assertThat(primary.relatedSignals().get(0).sourceId()).isEqualTo(35L);
        assertThat(primary.relatedSignals().get(0).sourceName()).isEqualTo("Show HN: Git Worktree & Agent Workspaces");
        assertThat(primary.relatedSignals().get(0).provenance()).isEqualTo("show_hn");
        assertThat(primary.relatedSignals().get(0).titleZh()).isEqualTo("Show HN：Orca 并行 Agent 工作区");
        assertThat(primary.relatedSignals().get(0).score()).isEqualTo(84);
        assertThat(primary.relatedSignals().get(1).score()).isEqualTo(76);
    }

    @Test
    void deduplicatesSameSourceReleasesWithoutResonanceBoostAndRespects14DayProximity() {
        OffsetDateTime now = OffsetDateTime.parse("2026-12-14T12:00:00Z");

        // Two releases from the SAME sourceId within 14 days -> deduplicated, resonanceCount=1, resonanceBoost=0
        ItemCardDto relNew = card(
                201L, 11L, "Releases: anthropics/claude-code", "official",
                "https://github.com/anthropics/claude-code/releases/tag/v1.2.0",
                "claude-code v1.2.0", "Claude Code v1.2.0", "新版发布",
                Map.of("repo_full_name", "anthropics/claude-code", "stars", 35000),
                "must_read", 91, now.minusDays(1)
        );
        ItemCardDto relPrev = card(
                202L, 11L, "Releases: anthropics/claude-code", "official",
                "https://github.com/anthropics/claude-code/releases/tag/v1.1.9",
                "claude-code v1.1.9", "Claude Code v1.1.9", "补丁发布",
                Map.of("repo_full_name", "anthropics/claude-code", "stars", 34900),
                "must_read", 84, now.minusDays(4)
        );
        // Release from 6 months earlier -> MUST NOT merge with recent cluster
        ItemCardDto relOld = card(
                203L, 11L, "Releases: anthropics/claude-code", "official",
                "https://github.com/anthropics/claude-code/releases/tag/v0.5.0",
                "claude-code v0.5.0", null, null,
                Map.of("repo_full_name", "anthropics/claude-code", "stars", 12000),
                "must_read", 88, now.minusDays(180)
        );

        List<ItemCardDto> clustered = EventClustering.clusterItems(List.of(relPrev, relOld, relNew), 14);
        assertThat(clustered).hasSize(2);

        ItemCardDto recentPrimary = clustered.stream().filter(c -> c.id().equals(201L)).findFirst().orElseThrow();
        assertThat(recentPrimary.resonanceCount()).isEqualTo(1);
        assertThat(recentPrimary.resonanceBoost()).isEqualTo(0);
        assertThat(recentPrimary.analysis().score()).isEqualTo(91);
        assertThat(recentPrimary.relatedSignals()).extracting(RelatedSignalDto::id).containsExactly(202L);

        ItemCardDto oldPrimary = clustered.stream().filter(c -> c.id().equals(203L)).findFirst().orElseThrow();
        assertThat(oldPrimary.resonanceCount()).isEqualTo(1);
        assertThat(oldPrimary.resonanceBoost()).isEqualTo(0);
        assertThat(oldPrimary.relatedSignals()).isEmpty();
    }

    @Test
    void neverBoostsSkipItemsAndUpgradesNonSkipSkimToMustReadWhenBoostedPast80() {
        OffsetDateTime now = OffsetDateTime.parse("2026-12-14T12:00:00Z");

        // 1. All-skip cluster across 3 sources -> resonanceBoost MUST remain 0, verdict stays skip
        ItemCardDto skip1 = card(
                301L, 1L, "Source A", "community",
                "https://example.com/pr-fluff", "PR Fluff", null, null, Map.of(),
                "skip", 30, now.minusHours(1)
        );
        ItemCardDto skip2 = card(
                302L, 2L, "Source B", "community",
                "https://www.example.com/pr-fluff/?utm_source=x", "PR Fluff 2", null, null, Map.of(),
                "skip", 28, now.minusHours(2)
        );
        ItemCardDto skip3 = card(
                303L, 3L, "Source C", "community",
                "https://example.com/pr-fluff/", "PR Fluff 3", null, null, Map.of(),
                "skip", 25, now.minusHours(3)
        );

        List<ItemCardDto> skipClustered = EventClustering.clusterItems(List.of(skip1, skip2, skip3));
        assertThat(skipClustered).hasSize(1);
        assertThat(skipClustered.get(0).resonanceCount()).isEqualTo(3);
        assertThat(skipClustered.get(0).resonanceBoost()).isEqualTo(0);
        assertThat(skipClustered.get(0).analysis().score()).isEqualTo(30);
        assertThat(skipClustered.get(0).analysis().verdict()).isEqualTo("skip");

        // 2. Non-skip skim (score 78) across 2 sources -> +3 boost => 81, verdict upgrades to must_read
        ItemCardDto blog = card(
                310L, 10L, "OpenAI News", "lab_blog",
                "https://openai.com/index/new-evals", "New Evals", "OpenAI 新评测框架", "评测框架中文总结",
                Map.of(), "skim", 78, now.minusHours(2)
        );
        ItemCardDto hn = card(
                311L, 20L, "HN Radar", "show_hn",
                "https://www.openai.com/index/new-evals?utm_source=hn", "New Evals (HN)", null, null,
                Map.of(), "skim", 78, now.minusHours(1)
        );

        List<ItemCardDto> boosted = EventClustering.clusterItems(List.of(hn, blog));
        assertThat(boosted).hasSize(1);
        assertThat(boosted.get(0).id()).isEqualTo(310L); // bilingual + lab_blog wins tie over bare HN
        assertThat(boosted.get(0).resonanceCount()).isEqualTo(2);
        assertThat(boosted.get(0).resonanceBoost()).isEqualTo(3);
        assertThat(boosted.get(0).analysis().score()).isEqualTo(81);
        assertThat(boosted.get(0).analysis().verdict()).isEqualTo("must_read");
    }

    @Test
    void capsRelatedSignalsAt8PreferringDistinctSourcesFirst() {
        OffsetDateTime now = OffsetDateTime.parse("2026-12-14T12:00:00Z");
        List<ItemCardDto> candidates = new ArrayList<>();
        candidates.add(card(
                400L, 1L, "Primary Source", "github_radar",
                "https://github.com/acme/super-agent", "super-agent", "超级 Agent", "中文摘要",
                Map.of("stars", 5000), "must_read", 90, now
        ));
        // 2 same-source siblings with high score (89, 88)
        candidates.add(card(
                401L, 1L, "Primary Source", "github_radar",
                "https://github.com/acme/super-agent/releases/tag/v1", "super-agent v1", null, null,
                Map.of(), "must_read", 89, now.minusHours(1)
        ));
        // 9 distinct-source siblings
        for (int i = 0; i < 9; i++) {
            candidates.add(card(
                    410L + i, 10L + i, "Source " + i, "community",
                    "https://github.com/acme/super-agent", "Mention " + i, null, null,
                    Map.of(), "skim", 70 + i, now.minusHours(i + 1)
            ));
        }

        List<ItemCardDto> clustered = EventClustering.clusterItems(candidates);
        assertThat(clustered).hasSize(1);
        assertThat(clustered.get(0).relatedSignals()).hasSize(8);
        // All 8 slots should go to distinct sources first (highest score first: 418 down to 411)
        assertThat(clustered.get(0).relatedSignals())
                .extracting(RelatedSignalDto::id)
                .containsExactly(418L, 417L, 416L, 415L, 414L, 413L, 412L, 411L);
    }

    @Test
    void wiresClusteringIntoListFeedWeeklyTopAndItemDetailWhileBypassingWhenSourceIdOrClusterFalse() {
        FathomQueryService service = new FathomQueryService(sourceMapper, itemMapper, analysisMapper, noteMapper);
        OffsetDateTime now = OffsetDateTime.now(ZoneOffset.UTC);

        SourceEntity sRadar = source(10L, "ai_agent", "GitHub Radar: Agent Orchestrators");
        SourceEntity sHn = source(20L, "oss_design", "Show HN: Agent Workspaces");
        SourceEntity sLobsters = source(30L, "oss_design", "Lobsters: Show");

        ItemEntity eRadar = entity(
                501L, 10L, "stablyai/orca", "https://github.com/stablyai/orca",
                "github_radar", Map.of("repo_full_name", "stablyai/orca", "stars", 1800), now.minusHours(3)
        );
        ItemEntity eHn = entity(
                502L, 20L, "Show HN: Orca", "https://news.ycombinator.com/item?id=55501",
                "show_hn", Map.of("external_url", "https://github.com/stablyai/orca"), now.minusHours(2)
        );
        ItemEntity eLobsters = entity(
                503L, 30L, "Orca on Lobsters", "https://github.com/StablyAI/Orca/releases/tag/v1.0.0",
                "community", Map.of(), now.minusHours(1)
        );
        ItemEntity eOther = entity(
                504L, 10L, "Solo High Score Repo", "https://github.com/other/solo-tool",
                "github_radar", Map.of("repo_full_name", "other/solo-tool", "stars", 900), now.minusHours(4)
        );

        ItemAnalysisEntity aRadar = analysis(501L, "must_read", 88, "Orca 工作区", "多智能体并行开发工具");
        ItemAnalysisEntity aHn = analysis(502L, "must_read", 83, "Show HN：Orca", "社区热议");
        ItemAnalysisEntity aLobsters = analysis(503L, "skim", 75, null, null);
        ItemAnalysisEntity aOther = analysis(504L, "must_read", 91, "Solo 工具", "独立工具");

        when(sourceMapper.selectList(any())).thenReturn(List.of(sRadar, sHn, sLobsters));
        when(itemMapper.selectList(any())).thenReturn(List.of(eRadar, eHn, eLobsters, eOther));
        when(analysisMapper.selectList(any())).thenReturn(List.of(aRadar, aHn, aLobsters, aOther));

        // 1. Default GET /api/items (cluster=true): 501+502+503 collapse into 1 card boosted 88+6=94 -> outranks 504 (91)!
        List<ItemCardDto> feed = service.listFeed(
                null, null, null, null, null, null, null, null, 20, null, "score", 7, true, null, 0, true
        );
        assertThat(feed).extracting(ItemCardDto::id).containsExactly(501L, 504L);
        assertThat(feed.get(0).resonanceCount()).isEqualTo(3);
        assertThat(feed.get(0).resonanceBoost()).isEqualTo(6);
        assertThat(feed.get(0).analysis().score()).isEqualTo(94);
        assertThat(feed.get(0).relatedSignals()).extracting(RelatedSignalDto::id).containsExactly(502L, 503L);
        assertThat(feed.get(1).resonanceCount()).isEqualTo(1);
        assertThat(feed.get(1).resonanceBoost()).isEqualTo(0);

        // 2. cluster=false bypasses clustering -> all 4 items returned unboosted
        List<ItemCardDto> unclustered = service.listFeed(
                null, null, null, null, null, null, null, null, 20, null, "score", 7, true, null, 0, false
        );
        assertThat(unclustered).extracting(ItemCardDto::id).containsExactly(504L, 501L, 502L, 503L);
        assertThat(unclustered).allSatisfy(c -> {
            assertThat(c.resonanceCount()).isEqualTo(1);
            assertThat(c.resonanceBoost()).isEqualTo(0);
            assertThat(c.relatedSignals()).isEmpty();
        });

        // 3. Filtering by single sourceId bypasses cross-source clustering automatically
        List<ItemCardDto> singleSource = service.listFeed(
                null, 10L, null, null, null, null, null, null, 20, null, "score", 7, true, null, 0, true
        );
        assertThat(singleSource).extracting(ItemCardDto::id).containsExactly(504L, 501L);
        assertThat(singleSource.get(1).resonanceCount()).isEqualTo(1);
        assertThat(singleSource.get(1).resonanceBoost()).isEqualTo(0);
        assertThat(singleSource.get(1).analysis().score()).isEqualTo(88);

        // 4. GET /api/digests/weekly reuses clusterItems & returns resonance metadata
        WeeklyTopDto weekly = service.getWeeklyTop(7, 10, null, null);
        assertThat(weekly.items()).extracting(ItemCardDto::id).containsExactly(501L, 504L);
        assertThat(weekly.items().get(0).resonanceCount()).isEqualTo(3);
        assertThat(weekly.items().get(0).resonanceBoost()).isEqualTo(6);
        assertThat(weekly.items().get(0).analysis().score()).isEqualTo(94);
        assertThat(weekly.items().get(0).relatedSignals()).extracting(RelatedSignalDto::id).containsExactly(502L, 503L);

        // 5. GET /api/items/:id populates eventKey, resonanceCount, resonanceBoost, boosted score, relatedSignals
        when(itemMapper.selectById(501L)).thenReturn(eRadar);
        when(sourceMapper.selectById(10L)).thenReturn(sRadar);
        when(analysisMapper.selectOne(any())).thenReturn(aRadar);

        Optional<ItemDetailDto> detailOpt = service.getItemDetail(501L, null);
        assertThat(detailOpt).isPresent();
        ItemDetailDto detail = detailOpt.get();
        assertThat(detail.eventKey()).isEqualTo("repo:stablyai/orca");
        assertThat(detail.resonanceCount()).isEqualTo(3);
        assertThat(detail.resonanceBoost()).isEqualTo(6);
        assertThat(detail.analysis().score()).isEqualTo(94);
        assertThat(detail.relatedSignals()).extracting(RelatedSignalDto::id).containsExactly(502L, 503L);
        verifyNoInteractions(noteMapper);

        // 6. Authenticated bookmark on sibling OR-preserved on primary without leaking to anonymous
        UserNoteEntity siblingBookmark = new UserNoteEntity();
        siblingBookmark.setUserId(99L);
        siblingBookmark.setItemId(502L);
        siblingBookmark.setIsBookmarked(true);
        siblingBookmark.setIsRead(false);
        when(noteMapper.selectList(any())).thenReturn(List.of(siblingBookmark));

        List<ItemCardDto> authedFeed = service.listFeed(
                null, null, null, null, null, null, null, null, 20, 99L, "score", 7, true, null, 0, true
        );
        assertThat(authedFeed.get(0).id()).isEqualTo(501L);
        assertThat(authedFeed.get(0).note().isBookmarked()).isTrue();
    }

    @Test
    void weeklyTopEnrichesHighScorePrimaryWithLowerScoredSiblingOutsideTopNSlice() {
        FathomQueryService service = new FathomQueryService(sourceMapper, itemMapper, analysisMapper, noteMapper);
        OffsetDateTime now = OffsetDateTime.now(ZoneOffset.UTC);

        SourceEntity relSrc = source(5L, "ai_agent", "Releases: anthropics/claude-code");
        SourceEntity repoSrc = source(32L, "ai_agent", "Anthropic Official Repos & Cookbooks");
        SourceEntity fillerSrc = source(40L, "ai_engineering", "Engineering Radar");

        List<ItemEntity> allEntities = new ArrayList<>();
        List<ItemAnalysisEntity> allAnalyses = new ArrayList<>();

        // Primary item #3 (score 88)
        allEntities.add(entity(
                3L, 5L, "anthropics/claude-code v1.0.42",
                "https://github.com/anthropics/claude-code/releases/tag/v1.0.42",
                "official", Map.of("repo_full_name", "anthropics/claude-code", "stars", 42000),
                now.minusDays(5)
        ));
        allAnalyses.add(analysis(3L, "must_read", 88, "Claude Code v1.0.42", "沙箱与子 Agent 预算"));

        // 45 distinct filler items with scores 80..87 -> pushes score-62 sibling outside top-40 candidate slice!
        for (int i = 0; i < 45; i++) {
            long id = 1000L + i;
            allEntities.add(entity(
                    id, 40L, "Filler Signal " + i,
                    "https://example.dev/filler-" + i,
                    "engineering_blog", Map.of(),
                    now.minusDays(1).minusMinutes(i)
            ));
            allAnalyses.add(analysis(id, "must_read", 80 + (i % 8), "信号 " + i, "摘要 " + i));
        }

        // Lower-scored sibling #324 (score 62) from a second source outside the top-40 slice
        allEntities.add(entity(
                324L, 32L, "anthropics/claude-code",
                "https://github.com/anthropics/claude-code",
                "official", Map.of("repo_full_name", "anthropics/claude-code"),
                now.minusDays(5).plusHours(6)
        ));
        allAnalyses.add(analysis(324L, "skim", 62, null, null));

        when(sourceMapper.selectList(any())).thenReturn(List.of(relSrc, repoSrc, fillerSrc));
        when(itemMapper.selectList(any())).thenReturn(allEntities);
        when(analysisMapper.selectList(any())).thenReturn(allAnalyses);

        WeeklyTopDto weekly = service.getWeeklyTop(7, 10, null, null);
        assertThat(weekly.items()).hasSize(10);
        // #3 gets +3 boost (88 -> 91) and ranks #1, with #324 in relatedSignals and NOT resurrected as standalone
        ItemCardDto top = weekly.items().get(0);
        assertThat(top.id()).isEqualTo(3L);
        assertThat(top.resonanceCount()).isEqualTo(2);
        assertThat(top.resonanceBoost()).isEqualTo(3);
        assertThat(top.analysis().score()).isEqualTo(91);
        assertThat(top.relatedSignals()).extracting(RelatedSignalDto::id).containsExactly(324L);
        assertThat(weekly.items()).extracting(ItemCardDto::id).doesNotContain(324L);
    }

    @Test
    void listFeedDays1EnrichesRecentItemWith3DayOldSiblingWithoutResurrectingOldOrBoostingSkip() {
        FathomQueryService service = new FathomQueryService(sourceMapper, itemMapper, analysisMapper, noteMapper);
        OffsetDateTime now = OffsetDateTime.now(ZoneOffset.UTC);

        SourceEntity relSrc = source(5L, "ai_agent", "Releases: anthropics/claude-code");
        SourceEntity repoSrc = source(32L, "ai_agent", "Anthropic Official Repos & Cookbooks");
        SourceEntity skipSrc1 = source(50L, "oss_design", "Community Feed A");
        SourceEntity skipSrc2 = source(51L, "oss_design", "Community Feed B");

        // Fresh 24h release (eligible primary for days=1)
        ItemEntity freshRelease = entity(
                901L, 5L, "anthropics/claude-code v2.1.350",
                "https://github.com/anthropics/claude-code/releases/tag/v2.1.350",
                "official", Map.of("repo_full_name", "anthropics/claude-code"),
                now.minusHours(4)
        );
        // 3-day-old sibling from second source (outside days=1 window, inside 14-day lookback)
        ItemEntity oldSibling = entity(
                324L, 32L, "anthropics/claude-code",
                "https://github.com/anthropics/claude-code",
                "official", Map.of("repo_full_name", "anthropics/claude-code"),
                now.minusDays(3)
        );
        // 24h skip item whose 2-day-old sibling is from a second source -> MUST NEVER be boosted
        ItemEntity freshSkip = entity(
                902L, 50L, "Marketing Fluff",
                "https://example.com/fluff-launch",
                "community", Map.of(),
                now.minusHours(3)
        );
        ItemEntity skipSibling = entity(
                903L, 51L, "Marketing Fluff Discussion",
                "https://www.example.com/fluff-launch?utm_source=hn",
                "community", Map.of(),
                now.minusDays(2)
        );

        ItemAnalysisEntity aFresh = analysis(901L, "must_read", 84, "Claude Code v2.1.350", "新版发布");
        ItemAnalysisEntity aOld = analysis(324L, "skim", 62, null, null);
        ItemAnalysisEntity aSkip = analysis(902L, "skip", 25, null, null);
        ItemAnalysisEntity aSkipSib = analysis(903L, "skim", 70, null, null);

        when(sourceMapper.selectList(any())).thenReturn(List.of(relSrc, repoSrc, skipSrc1, skipSrc2));
        when(itemMapper.selectList(any())).thenReturn(List.of(freshRelease, oldSibling, freshSkip, skipSibling));
        when(analysisMapper.selectList(any())).thenReturn(List.of(aFresh, aOld, aSkip, aSkipSib));

        // 1. days=1, excludeSkip=true -> ONLY fresh 24h item #901 returned, enriched by 3-day-old #324!
        List<ItemCardDto> day1 = service.listFeed(
                null, null, null, null, null, null, null, null, 20, null, "score", 1, true, null, 0, true
        );
        assertThat(day1).extracting(ItemCardDto::id).containsExactly(901L);
        assertThat(day1.get(0).resonanceCount()).isEqualTo(2);
        assertThat(day1.get(0).resonanceBoost()).isEqualTo(3);
        assertThat(day1.get(0).analysis().score()).isEqualTo(87);
        assertThat(day1.get(0).relatedSignals()).extracting(RelatedSignalDto::id).containsExactly(324L);

        // 2. days=1, excludeSkip=false -> skip item #902 is NEVER resonance-boosted
        List<ItemCardDto> day1WithSkip = service.listFeed(
                null, null, null, null, null, null, null, null, 20, null, "score", 1, false, null, 0, true
        );
        assertThat(day1WithSkip).extracting(ItemCardDto::id).containsExactly(901L, 902L);
        ItemCardDto skipCard = day1WithSkip.get(1);
        assertThat(skipCard.resonanceCount()).isEqualTo(2);
        assertThat(skipCard.resonanceBoost()).isEqualTo(0);
        assertThat(skipCard.analysis().score()).isEqualTo(25);
        assertThat(skipCard.analysis().verdict()).isEqualTo("skip");

        // 3. sourceId filter bypasses clustering & cross-source sibling lookback cleanly
        List<ItemCardDto> bySource = service.listFeed(
                null, 5L, null, null, null, null, null, null, 20, null, "score", 1, true, null, 0, true
        );
        assertThat(bySource).extracting(ItemCardDto::id).containsExactly(901L);
        assertThat(bySource.get(0).resonanceCount()).isEqualTo(1);
        assertThat(bySource.get(0).resonanceBoost()).isEqualTo(0);
        assertThat(bySource.get(0).analysis().score()).isEqualTo(84);
        assertThat(bySource.get(0).relatedSignals()).isEmpty();
    }

    private static ItemCardDto card(Long id,
                                    Long sourceId,
                                    String sourceName,
                                    String provenance,
                                    String canonicalUrl,
                                    String title,
                                    String titleZh,
                                    String summaryZh,
                                    Map<String, Object> metadata,
                                    String verdict,
                                    Integer score,
                                    OffsetDateTime publishedAt) {
        AnalysisDto analysis = score != null
                ? new AnalysisDto(
                        "One liner",
                        titleZh,
                        title,
                        summaryZh,
                        "English summary",
                        List.of(),
                        List.of(),
                        verdict,
                        score,
                        List.of(),
                        "",
                        List.of(),
                        null,
                        "gpt-4o-mini",
                        publishedAt
                )
                : null;
        return new ItemCardDto(
                id,
                sourceId,
                sourceName,
                "ai_agent",
                canonicalUrl,
                "repo",
                provenance,
                title,
                titleZh,
                title,
                summaryZh,
                "English summary",
                List.of(),
                List.of(),
                "author",
                "summary",
                metadata,
                "analyzed",
                publishedAt,
                publishedAt,
                analysis,
                new NoteDto(false, false, null, null),
                EventClustering.extractEventKey(canonicalUrl, metadata, title, "summary"),
                1,
                0,
                List.of()
        );
    }

    private static SourceEntity source(Long id, String packCode, String name) {
        SourceEntity s = new SourceEntity();
        s.setId(id);
        s.setPackCode(packCode);
        s.setName(name);
        return s;
    }

    private static ItemEntity entity(Long id,
                                     Long sourceId,
                                     String title,
                                     String url,
                                     String provenance,
                                     Map<String, Object> metadata,
                                     OffsetDateTime publishedAt) {
        ItemEntity e = new ItemEntity();
        e.setId(id);
        e.setSourceId(sourceId);
        e.setTitle(title);
        e.setCanonicalUrl(url);
        e.setContentType("repo");
        e.setProvenance(provenance);
        e.setMetadataJson(metadata);
        e.setPublishedAt(publishedAt);
        e.setFetchedAt(publishedAt);
        return e;
    }

    private static ItemAnalysisEntity analysis(Long itemId,
                                               String verdict,
                                               int score,
                                               String titleZh,
                                               String summaryZh) {
        ItemAnalysisEntity a = new ItemAnalysisEntity();
        a.setItemId(itemId);
        a.setVerdict(verdict);
        a.setScore(score);
        a.setOneLiner("Summary for " + itemId);
        a.setTitleZh(titleZh);
        a.setSummaryZh(summaryZh);
        return a;
    }
}
