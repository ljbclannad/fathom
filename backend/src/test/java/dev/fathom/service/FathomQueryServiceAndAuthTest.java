package dev.fathom.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import dev.fathom.auth.AdminAuthFilter;
import dev.fathom.auth.AdminTokenService;
import dev.fathom.auth.AuthContext;
import dev.fathom.auth.AuthenticatedUser;
import dev.fathom.auth.UnauthorizedException;
import dev.fathom.config.FathomProperties;
import dev.fathom.dto.ApiDtos.ItemCardDto;
import dev.fathom.dto.ApiDtos.ItemDetailDto;
import dev.fathom.dto.ApiDtos.MarkReadRequest;
import dev.fathom.dto.ApiDtos.MarkReadResponse;
import dev.fathom.dto.ApiDtos.NoteDto;
import dev.fathom.dto.ApiDtos.PackStatsDto;
import dev.fathom.dto.ApiDtos.PackSummary;
import dev.fathom.dto.ApiDtos.SourceStatsDto;
import dev.fathom.dto.ApiDtos.StatsSummaryDto;
import dev.fathom.dto.ApiDtos.TagStatDto;
import dev.fathom.dto.ApiDtos.UpdateNoteRequest;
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
import org.mockito.ArgumentCaptor;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.mock.web.MockFilterChain;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;

import java.time.OffsetDateTime;
import java.util.List;
import java.util.Optional;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;

@ExtendWith(MockitoExtension.class)
class FathomQueryServiceAndAuthTest {

    @Mock
    private SourceMapper sourceMapper;
    @Mock
    private ItemMapper itemMapper;
    @Mock
    private ItemAnalysisMapper analysisMapper;
    @Mock
    private UserNoteMapper noteMapper;

    @Test
    void enforcesStrictPerUserIsolationBetweenUserAUserBAndAnonymous() {
        FathomQueryService service = new FathomQueryService(sourceMapper, itemMapper, analysisMapper, noteMapper);

        SourceEntity src1 = new SourceEntity();
        src1.setId(1L);
        src1.setPackCode("ai_agent");
        src1.setName("Skills Feed");

        SourceEntity src2 = new SourceEntity();
        src2.setId(2L);
        src2.setPackCode("ai_engineering");
        src2.setName("Simon Willison");

        OffsetDateTime now = OffsetDateTime.now();

        ItemEntity item1 = new ItemEntity();
        item1.setId(10L);
        item1.setSourceId(1L);
        item1.setTitle("Skill One");
        item1.setCanonicalUrl("https://example.com/1");
        item1.setPublishedAt(now.minusHours(2));

        ItemEntity item2 = new ItemEntity();
        item2.setId(20L);
        item2.setSourceId(2L);
        item2.setTitle("Article Two");
        item2.setCanonicalUrl("https://example.com/2");
        item2.setPublishedAt(now.minusDays(3));

        ItemAnalysisEntity a1 = new ItemAnalysisEntity();
        a1.setItemId(10L);
        a1.setVerdict("must_read");
        a1.setScore(92);

        // User A (id=100) bookmarked & read item 20 with private note
        UserNoteEntity userANote = new UserNoteEntity();
        userANote.setId(99L);
        userANote.setUserId(100L);
        userANote.setItemId(20L);
        userANote.setIsRead(true);
        userANote.setIsBookmarked(true);
        userANote.setNoteMarkdown("User A private takeaway");

        // User B (id=200) bookmarked & read item 10 with a different private note
        UserNoteEntity userBNote = new UserNoteEntity();
        userBNote.setId(100L);
        userBNote.setUserId(200L);
        userBNote.setItemId(10L);
        userBNote.setIsRead(true);
        userBNote.setIsBookmarked(true);
        userBNote.setNoteMarkdown("User B private takeaway");

        when(sourceMapper.selectList(any())).thenReturn(List.of(src1, src2));
        when(itemMapper.selectList(any())).thenReturn(List.of(item1, item2));
        when(analysisMapper.selectList(any())).thenReturn(List.of(a1));

        // 1. Anonymous visitor: NEVER queries noteMapper, never leaks bookmarks/read/notes
        List<ItemCardDto> anonFeed = service.listFeed(null, null, null, null, null, null, null, null, 50, null);
        assertThat(anonFeed).hasSize(2);
        assertThat(anonFeed).allSatisfy(card -> {
            assertThat(card.note().isBookmarked()).isFalse();
            assertThat(card.note().isRead()).isFalse();
            assertThat(card.note().noteMarkdown()).isNull();
        });

        // Anonymous bookmarkedOnly=true -> empty list
        List<ItemCardDto> anonBookmarked = service.listFeed(null, null, null, null, null, null, true, null, 50, null);
        assertThat(anonBookmarked).isEmpty();

        // Anonymous getItemDetail -> noteMarkdown = null, isBookmarked = false, isRead = false
        when(itemMapper.selectById(20L)).thenReturn(item2);
        when(sourceMapper.selectById(2L)).thenReturn(src2);
        when(analysisMapper.selectOne(any())).thenReturn(null);
        Optional<ItemDetailDto> anonDetail = service.getItemDetail(20L, null);
        assertThat(anonDetail).isPresent();
        assertThat(anonDetail.get().note().isBookmarked()).isFalse();
        assertThat(anonDetail.get().note().isRead()).isFalse();
        assertThat(anonDetail.get().note().noteMarkdown()).isNull();

        // Anonymous stats summary -> bookmarkedItems=0, unreadItems=totalItems
        StatsSummaryDto anonStats = service.getStatsSummary(null);
        assertThat(anonStats.totalItems()).isEqualTo(2);
        assertThat(anonStats.unreadItems()).isEqualTo(2);
        assertThat(anonStats.bookmarkedItems()).isEqualTo(0);
        assertThat(anonStats.mustReadUnread()).isEqualTo(1);
        assertThat(anonStats.bySource().get(0).unread()).isEqualTo(1);
        assertThat(anonStats.bySource().get(1).unread()).isEqualTo(1);

        verifyNoInteractions(noteMapper);

        // Anonymous writes are rejected even at service layer
        assertThatThrownBy(() -> service.upsertNote(10L, new UpdateNoteRequest(true, true, "hi"), null))
                .isInstanceOf(UnauthorizedException.class);
        assertThatThrownBy(() -> service.markItemsRead(new MarkReadRequest("ai_agent", null, null, true), null))
                .isInstanceOf(UnauthorizedException.class);

        // 2. User A sees ONLY User A's notes/read-state/bookmarks
        when(noteMapper.selectList(any())).thenReturn(List.of(userANote));
        List<ItemCardDto> userABookmarked = service.listFeed(null, null, null, null, null, null, true, null, 50, 100L);
        assertThat(userABookmarked).hasSize(1);
        assertThat(userABookmarked.get(0).id()).isEqualTo(20L);
        assertThat(userABookmarked.get(0).note().noteMarkdown()).isEqualTo("User A private takeaway");

        List<ItemCardDto> userAUnread = service.listFeed(null, null, null, null, null, null, null, true, 50, 100L);
        assertThat(userAUnread).hasSize(1);
        assertThat(userAUnread.get(0).id()).isEqualTo(10L);

        StatsSummaryDto userAStats = service.getStatsSummary(100L);
        assertThat(userAStats.totalItems()).isEqualTo(2);
        assertThat(userAStats.unreadItems()).isEqualTo(1);
        assertThat(userAStats.bookmarkedItems()).isEqualTo(1);
        assertThat(userAStats.mustReadUnread()).isEqualTo(1);

        // 3. User B sees ONLY User B's notes/read-state/bookmarks
        when(noteMapper.selectList(any())).thenReturn(List.of(userBNote));
        List<ItemCardDto> userBBookmarked = service.listFeed(null, null, null, null, null, null, true, null, 50, 200L);
        assertThat(userBBookmarked).hasSize(1);
        assertThat(userBBookmarked.get(0).id()).isEqualTo(10L);
        assertThat(userBBookmarked.get(0).note().noteMarkdown()).isEqualTo("User B private takeaway");

        StatsSummaryDto userBStats = service.getStatsSummary(200L);
        assertThat(userBStats.totalItems()).isEqualTo(2);
        assertThat(userBStats.unreadItems()).isEqualTo(1);
        assertThat(userBStats.bookmarkedItems()).isEqualTo(1);
        assertThat(userBStats.mustReadUnread()).isEqualTo(0); // item 10 (must_read) is read by User B

        // 4. markItemsRead inserts note scoped to current userId
        when(noteMapper.selectList(any())).thenReturn(List.of(userANote));
        when(noteMapper.insert(any(UserNoteEntity.class))).thenReturn(1);
        MarkReadResponse markReadRes = service.markItemsRead(new MarkReadRequest("ai_agent", null, null, true), 100L);
        assertThat(markReadRes.updatedCount()).isEqualTo(1);

        ArgumentCaptor<UserNoteEntity> insertedNoteCaptor = ArgumentCaptor.forClass(UserNoteEntity.class);
        verify(noteMapper, times(1)).insert(insertedNoteCaptor.capture());
        assertThat(insertedNoteCaptor.getValue().getUserId()).isEqualTo(100L);
        assertThat(insertedNoteCaptor.getValue().getItemId()).isEqualTo(10L);
        assertThat(insertedNoteCaptor.getValue().getIsRead()).isTrue();
    }

    @Test
    void upsertNotePersistsStrictlyUnderCurrentUserId() {
        FathomQueryService service = new FathomQueryService(sourceMapper, itemMapper, analysisMapper, noteMapper);

        ItemEntity item = new ItemEntity();
        item.setId(55L);
        item.setTitle("Deep Dive Item");

        when(itemMapper.selectById(55L)).thenReturn(item);
        when(noteMapper.selectOne(any())).thenReturn(null);
        when(noteMapper.insert(any(UserNoteEntity.class))).thenReturn(1);

        NoteDto result = service.upsertNote(55L, new UpdateNoteRequest(true, true, "My personal note"), 777L);
        assertThat(result.isBookmarked()).isTrue();
        assertThat(result.isRead()).isTrue();
        assertThat(result.noteMarkdown()).isEqualTo("My personal note");

        ArgumentCaptor<UserNoteEntity> captor = ArgumentCaptor.forClass(UserNoteEntity.class);
        verify(noteMapper).insert(captor.capture());
        assertThat(captor.getValue().getUserId()).isEqualTo(777L);
        assertThat(captor.getValue().getItemId()).isEqualTo(55L);
    }

    @Test
    void sortsFeedByScoreDescendingByDefaultAndSupportsLatestSort() {
        FathomQueryService service = new FathomQueryService(sourceMapper, itemMapper, analysisMapper, noteMapper);

        SourceEntity src = new SourceEntity();
        src.setId(1L);
        src.setPackCode("ai_engineering");
        src.setName("AI Engineering");

        OffsetDateTime base = OffsetDateTime.parse("2026-04-16T12:00:00Z");

        ItemEntity lowScoreRecent = new ItemEntity();
        lowScoreRecent.setId(101L);
        lowScoreRecent.setSourceId(1L);
        lowScoreRecent.setTitle("Low score recent");
        lowScoreRecent.setPublishedAt(base.minusHours(1));
        lowScoreRecent.setFetchedAt(base.minusHours(1));

        ItemEntity highScore80Older = new ItemEntity();
        highScore80Older.setId(102L);
        highScore80Older.setSourceId(1L);
        highScore80Older.setTitle("Score 80 older");
        highScore80Older.setPublishedAt(base.minusDays(2));
        highScore80Older.setFetchedAt(base.minusDays(2));

        ItemEntity highScore80Newer = new ItemEntity();
        highScore80Newer.setId(103L);
        highScore80Newer.setSourceId(1L);
        highScore80Newer.setTitle("Score 80 newer");
        highScore80Newer.setPublishedAt(base.minusHours(5));
        highScore80Newer.setFetchedAt(base.minusHours(5));

        ItemEntity topScore90Oldest = new ItemEntity();
        topScore90Oldest.setId(104L);
        topScore90Oldest.setSourceId(1L);
        topScore90Oldest.setTitle("Score 90 oldest");
        topScore90Oldest.setPublishedAt(base.minusDays(4));
        topScore90Oldest.setFetchedAt(base.minusDays(4));

        ItemEntity unanalyzedNewest = new ItemEntity();
        unanalyzedNewest.setId(105L);
        unanalyzedNewest.setSourceId(1L);
        unanalyzedNewest.setTitle("Unanalyzed newest");
        unanalyzedNewest.setPublishedAt(null);
        unanalyzedNewest.setFetchedAt(base);

        ItemAnalysisEntity aLow = new ItemAnalysisEntity();
        aLow.setItemId(101L);
        aLow.setVerdict("skip");
        aLow.setScore(20);

        ItemAnalysisEntity a80Older = new ItemAnalysisEntity();
        a80Older.setItemId(102L);
        a80Older.setVerdict("must_read");
        a80Older.setScore(80);

        ItemAnalysisEntity a80Newer = new ItemAnalysisEntity();
        a80Newer.setItemId(103L);
        a80Newer.setVerdict("must_read");
        a80Newer.setScore(80);

        ItemAnalysisEntity a90 = new ItemAnalysisEntity();
        a90.setItemId(104L);
        a90.setVerdict("must_read");
        a90.setScore(90);

        when(sourceMapper.selectList(any())).thenReturn(List.of(src));
        // Return in chronological order from DB to verify sorting happens before applying limit
        when(itemMapper.selectList(any())).thenReturn(List.of(
                unanalyzedNewest,
                lowScoreRecent,
                highScore80Newer,
                highScore80Older,
                topScore90Oldest
        ));
        when(analysisMapper.selectList(any())).thenReturn(List.of(aLow, a80Older, a80Newer, a90));

        // 1. Default sort (null / omitted): 90 -> 80 (newer) -> 80 (older) -> 20 -> unanalyzed (0)
        List<ItemCardDto> defaultFeed = service.listFeed(null, null, null, null, null, null, null, null, 50, null);
        assertThat(defaultFeed).extracting(ItemCardDto::id)
                .containsExactly(104L, 103L, 102L, 101L, 105L);

        // 2. Explicit sort=score with tight limit=2 still returns top two highest scores (90, 80)
        List<ItemCardDto> topTwoByScore = service.listFeed(null, null, null, null, null, null, null, null, 2, null, "score");
        assertThat(topTwoByScore).extracting(ItemCardDto::id)
                .containsExactly(104L, 103L);

        // 3. sort=latest orders newest effective timestamp first (fetchedAt fallback when publishedAt is null)
        List<ItemCardDto> latestFeed = service.listFeed(null, null, null, null, null, null, null, null, 50, null, "latest");
        assertThat(latestFeed).extracting(ItemCardDto::id)
                .containsExactly(105L, 101L, 103L, 102L, 104L);
    }

    @Test
    void filtersByTimeWindowDaysAndExcludeSkipHarmoniouslyWithExistingFilters() {
        FathomQueryService service = new FathomQueryService(sourceMapper, itemMapper, analysisMapper, noteMapper);

        SourceEntity srcAgent = new SourceEntity();
        srcAgent.setId(1L);
        srcAgent.setPackCode("ai_agent");
        srcAgent.setName("Agent Radar");

        SourceEntity srcEng = new SourceEntity();
        srcEng.setId(2L);
        srcEng.setPackCode("ai_engineering");
        srcEng.setName("AI Engineering");

        OffsetDateTime now = OffsetDateTime.now();

        ItemEntity recentMustRead = new ItemEntity();
        recentMustRead.setId(201L);
        recentMustRead.setSourceId(1L);
        recentMustRead.setContentType("skill");
        recentMustRead.setTitle("Recent MCP Skill");
        recentMustRead.setPublishedAt(now.minusHours(12));
        recentMustRead.setFetchedAt(now.minusHours(11));

        ItemEntity recentSkip = new ItemEntity();
        recentSkip.setId(202L);
        recentSkip.setSourceId(1L);
        recentSkip.setContentType("article");
        recentSkip.setTitle("Recent Corporate PR Fluff");
        recentSkip.setPublishedAt(now.minusDays(1));
        recentSkip.setFetchedAt(now.minusDays(1));

        ItemEntity recentUnanalyzedFetchedFallback = new ItemEntity();
        recentUnanalyzedFetchedFallback.setId(203L);
        recentUnanalyzedFetchedFallback.setSourceId(2L);
        recentUnanalyzedFetchedFallback.setContentType("article");
        recentUnanalyzedFetchedFallback.setTitle("Fresh Unanalyzed Item");
        recentUnanalyzedFetchedFallback.setPublishedAt(null);
        recentUnanalyzedFetchedFallback.setFetchedAt(now.minusDays(2));

        ItemEntity oldMustRead = new ItemEntity();
        oldMustRead.setId(204L);
        oldMustRead.setSourceId(1L);
        oldMustRead.setContentType("harness");
        oldMustRead.setTitle("Old Harness Deep Dive");
        oldMustRead.setPublishedAt(now.minusDays(10));
        oldMustRead.setFetchedAt(now.minusDays(10));

        ItemAnalysisEntity aMustRead = new ItemAnalysisEntity();
        aMustRead.setItemId(201L);
        aMustRead.setVerdict("must_read");
        aMustRead.setScore(91);

        ItemAnalysisEntity aSkip = new ItemAnalysisEntity();
        aSkip.setItemId(202L);
        aSkip.setVerdict("skip");
        aSkip.setScore(25);

        ItemAnalysisEntity aOld = new ItemAnalysisEntity();
        aOld.setItemId(204L);
        aOld.setVerdict("must_read");
        aOld.setScore(95);

        when(sourceMapper.selectList(any())).thenReturn(List.of(srcAgent, srcEng));
        when(itemMapper.selectList(any())).thenReturn(List.of(
                recentMustRead,
                recentSkip,
                recentUnanalyzedFetchedFallback,
                oldMustRead
        ));
        when(analysisMapper.selectList(any())).thenReturn(List.of(aMustRead, aSkip, aOld));

        // 1. Default (days=null, excludeSkip=false) returns all 4 items sorted by score
        List<ItemCardDto> allItems = service.listFeed(null, null, null, null, null, null, null, null, 50, null, "score", null, false);
        assertThat(allItems).extracting(ItemCardDto::id).containsExactly(204L, 201L, 202L, 203L);

        // 2. days=3 keeps items published or fetched within 3 days, excluding 10-day-old item
        List<ItemCardDto> last3Days = service.listFeed(null, null, null, null, null, null, null, null, 50, null, "score", 3, false);
        assertThat(last3Days).extracting(ItemCardDto::id).containsExactly(201L, 202L, 203L);

        // 3. Non-positive days (0, -7) are ignored gracefully
        List<ItemCardDto> zeroDays = service.listFeed(null, null, null, null, null, null, null, null, 50, null, "score", 0, false);
        assertThat(zeroDays).hasSize(4);
        List<ItemCardDto> negativeDays = service.listFeed(null, null, null, null, null, null, null, null, 50, null, "score", -7, false);
        assertThat(negativeDays).hasSize(4);

        // 4. excludeSkip=true drops only verdict='skip', preserving must_read and unanalyzed items
        List<ItemCardDto> noSkip = service.listFeed(null, null, null, null, null, null, null, null, 50, null, "score", null, true);
        assertThat(noSkip).extracting(ItemCardDto::id).containsExactly(204L, 201L, 203L);

        // 5. Combined: pack=ai_agent + days=3 + excludeSkip=true + sort=latest
        List<ItemCardDto> combined = service.listFeed("ai_agent", null, null, null, null, null, null, null, 50, null, "latest", 3, true);
        assertThat(combined).extracting(ItemCardDto::id).containsExactly(201L);
    }

    @Test
    void filtersByExactTagCaseInsensitivelyAndPaginatesWithOffsetAndLimit() {
        FathomQueryService service = new FathomQueryService(sourceMapper, itemMapper, analysisMapper, noteMapper);

        SourceEntity src = new SourceEntity();
        src.setId(1L);
        src.setPackCode("ai_agent");
        src.setName("Agent Radar");

        OffsetDateTime now = OffsetDateTime.now();

        ItemEntity i1 = new ItemEntity();
        i1.setId(301L);
        i1.setSourceId(1L);
        i1.setTitle("MCP Harness 1");
        i1.setPublishedAt(now.minusHours(1));

        ItemEntity i2 = new ItemEntity();
        i2.setId(302L);
        i2.setSourceId(1L);
        i2.setTitle("MCP Server 2");
        i2.setPublishedAt(now.minusHours(2));

        ItemEntity i3 = new ItemEntity();
        i3.setId(303L);
        i3.setSourceId(1L);
        i3.setTitle("MCP Tool 3");
        i3.setPublishedAt(now.minusHours(3));

        ItemEntity i4 = new ItemEntity();
        i4.setId(304L);
        i4.setSourceId(1L);
        i4.setTitle("Substring Tag Item");
        i4.setPublishedAt(now.minusHours(4));

        ItemAnalysisEntity a1 = new ItemAnalysisEntity();
        a1.setItemId(301L);
        a1.setVerdict("must_read");
        a1.setScore(95);
        a1.setTagsJson(List.of("MCP", "harness"));

        ItemAnalysisEntity a2 = new ItemAnalysisEntity();
        a2.setItemId(302L);
        a2.setVerdict("must_read");
        a2.setScore(88);
        a2.setTagsJson(List.of("mcp", "agent"));

        ItemAnalysisEntity a3 = new ItemAnalysisEntity();
        a3.setItemId(303L);
        a3.setVerdict("skim");
        a3.setScore(72);
        a3.setTagsJson(List.of("mcp"));

        ItemAnalysisEntity a4 = new ItemAnalysisEntity();
        a4.setItemId(304L);
        a4.setVerdict("must_read");
        a4.setScore(99);
        a4.setTagsJson(List.of("mcp-server", "evals"));

        when(sourceMapper.selectList(any())).thenReturn(List.of(src));
        when(itemMapper.selectList(any())).thenReturn(List.of(i1, i2, i3, i4));
        when(analysisMapper.selectList(any())).thenReturn(List.of(a1, a2, a3, a4));

        // Exact case-insensitive match for tag="Mcp" excludes "mcp-server"
        List<ItemCardDto> tagPage1 = service.listFeed(
                null, null, null, null, null, null,
                null, null, 2, null, "score",
                null, false, "Mcp", 0
        );
        assertThat(tagPage1).extracting(ItemCardDto::id).containsExactly(301L, 302L);

        // Page 2 via offset=2, limit=2
        List<ItemCardDto> tagPage2 = service.listFeed(
                null, null, null, null, null, null,
                null, null, 2, null, "score",
                null, false, "mcp", 2
        );
        assertThat(tagPage2).extracting(ItemCardDto::id).containsExactly(303L);

        // Out-of-range offset returns empty cleanly
        List<ItemCardDto> tagPage3 = service.listFeed(
                null, null, null, null, null, null,
                null, null, 2, null, "score",
                null, false, "mcp", 10
        );
        assertThat(tagPage3).isEmpty();

        // Negative offset clamps to 0 and limit clamps to 1..100
        assertThat(FathomQueryService.normalizeFeedLimit(null)).isEqualTo(40);
        assertThat(FathomQueryService.normalizeFeedLimit(0)).isEqualTo(1);
        assertThat(FathomQueryService.normalizeFeedLimit(250)).isEqualTo(100);
        assertThat(FathomQueryService.normalizeFeedOffset(null)).isEqualTo(0);
        assertThat(FathomQueryService.normalizeFeedOffset(-5)).isEqualTo(0);
    }

    @Test
    void aggregatesTrendingTagsExcludesFillersAndFallsBackToAllTimeWhenWindowSparse() {
        FathomQueryService service = new FathomQueryService(sourceMapper, itemMapper, analysisMapper, noteMapper);
        OffsetDateTime now = OffsetDateTime.now();

        ItemEntity recent1 = new ItemEntity();
        recent1.setId(401L);
        recent1.setPublishedAt(now.minusDays(1));

        ItemEntity recent2 = new ItemEntity();
        recent2.setId(402L);
        recent2.setPublishedAt(now.minusDays(2));

        ItemEntity recentSkip = new ItemEntity();
        recentSkip.setId(403L);
        recentSkip.setPublishedAt(now.minusDays(1));

        ItemEntity old1 = new ItemEntity();
        old1.setId(404L);
        old1.setPublishedAt(now.minusDays(20));

        ItemEntity old2 = new ItemEntity();
        old2.setId(405L);
        old2.setPublishedAt(now.minusDays(25));

        ItemAnalysisEntity a1 = new ItemAnalysisEntity();
        a1.setItemId(401L);
        a1.setVerdict("must_read");
        a1.setTagsJson(List.of("MCP", "mcp", "article", "github"));

        ItemAnalysisEntity a2 = new ItemAnalysisEntity();
        a2.setItemId(402L);
        a2.setVerdict("skim");
        a2.setTagsJson(List.of("agent", "repo", "news"));

        ItemAnalysisEntity aSkip = new ItemAnalysisEntity();
        aSkip.setItemId(403L);
        aSkip.setVerdict("skip");
        aSkip.setTagsJson(List.of("pr-fluff", "release"));

        ItemAnalysisEntity aOld1 = new ItemAnalysisEntity();
        aOld1.setItemId(404L);
        aOld1.setVerdict("must_read");
        aOld1.setTagsJson(List.of("mcp", "evals", "harness"));

        ItemAnalysisEntity aOld2 = new ItemAnalysisEntity();
        aOld2.setItemId(405L);
        aOld2.setVerdict("must_read");
        aOld2.setTagsJson(List.of("evals", "skill-md"));

        when(itemMapper.selectList(any())).thenReturn(List.of(recent1, recent2, recentSkip, old1, old2));
        when(analysisMapper.selectList(any())).thenReturn(List.of(a1, a2, aSkip, aOld1, aOld2));

        // 7-day window only has 2 technical tags (mcp, agent) -> falls back gracefully to all-time!
        // Generic filler tags (article, repo, release, github, news) and skip items are excluded.
        List<TagStatDto> fallbackStats = service.getTagStats(0, 10);
        assertThat(fallbackStats).containsExactly(
                new TagStatDto("evals", 2),
                new TagStatDto("mcp", 2),
                new TagStatDto("agent", 1),
                new TagStatDto("harness", 1),
                new TagStatDto("skill-md", 1)
        );

        // When window itself has >= 3 technical tags (days=30), respects limit clamping (max 30)
        List<TagStatDto> top2 = service.getTagStats(30, 2);
        assertThat(top2).containsExactly(
                new TagStatDto("evals", 2),
                new TagStatDto("mcp", 2)
        );
        assertThat(FathomQueryService.normalizeTagStatsDays(null)).isEqualTo(7);
        assertThat(FathomQueryService.normalizeTagStatsDays(0)).isEqualTo(7);
        assertThat(FathomQueryService.normalizeTagStatsLimit(null)).isEqualTo(10);
        assertThat(FathomQueryService.normalizeTagStatsLimit(99)).isEqualTo(30);
    }

    @Test
    void enforcesRoleAuthorizationMatrixAcrossAnonymousUserAndAdmin() throws Exception {
        FathomProperties props = new FathomProperties();
        AdminTokenService tokenService = new AdminTokenService(props, new ObjectMapper());
        AdminAuthFilter filter = new AdminAuthFilter(tokenService, new ObjectMapper());

        String adminJwt = tokenService.issueToken(new AuthenticatedUser(1L, "admin", "Admin", null, "ADMIN")).token();
        String userJwt = tokenService.issueToken(new AuthenticatedUser(2L, "alice", "Alice", "https://avatar", "USER")).token();

        // 1. Public GET endpoints open for anonymous, USER, and ADMIN
        List<String> publicGetPaths = List.of(
                "/api/health",
                "/api/auth/me",
                "/api/auth/github/login",
                "/api/auth/github/callback",
                "/api/items",
                "/api/items/10",
                "/api/feed.xml",
                "/api/stats/summary",
                "/api/stats/tags",
                "/api/sources",
                "/api/sources/opml/export",
                "/api/packs",
                "/api/digests",
                "/api/digests/weekly"
        );
        for (String path : publicGetPaths) {
            assertThat(runFilter(filter, "GET", path, null).getStatus()).as("Anon GET " + path).isEqualTo(200);
            assertThat(runFilter(filter, "GET", path, userJwt).getStatus()).as("USER GET " + path).isEqualTo(200);
            assertThat(runFilter(filter, "GET", path, adminJwt).getStatus()).as("ADMIN GET " + path).isEqualTo(200);
        }

        // Public POST /api/auth/login remains open
        assertThat(runFilter(filter, "POST", "/api/auth/login", null).getStatus()).isEqualTo(200);

        // 2. Authenticated USER or ADMIN endpoints: 401 anonymous, 200 USER, 200 ADMIN
        List<String[]> userWriteEndpoints = List.of(
                new String[]{"PUT", "/api/items/10/note"},
                new String[]{"POST", "/api/items/10/note"},
                new String[]{"POST", "/api/items/mark-read"}
        );
        for (String[] ep : userWriteEndpoints) {
            assertThat(runFilter(filter, ep[0], ep[1], null).getStatus())
                    .as("Anon " + ep[0] + " " + ep[1]).isEqualTo(401);

            MockHttpServletRequest userReq = new MockHttpServletRequest(ep[0], ep[1]);
            userReq.addHeader("Authorization", "Bearer " + userJwt);
            MockHttpServletResponse userRes = new MockHttpServletResponse();
            filter.doFilter(userReq, userRes, new MockFilterChain());
            assertThat(userRes.getStatus()).as("USER " + ep[0] + " " + ep[1]).isEqualTo(200);
            assertThat(AuthContext.getUser(userReq))
                    .isPresent()
                    .get()
                    .extracting(AuthenticatedUser::id, AuthenticatedUser::username, AuthenticatedUser::role)
                    .containsExactly(2L, "alice", "USER");

            assertThat(runFilter(filter, ep[0], ep[1], adminJwt).getStatus())
                    .as("ADMIN " + ep[0] + " " + ep[1]).isEqualTo(200);
        }

        // 3. ADMIN-only endpoints: 401 anonymous, 403 USER, 200 ADMIN
        List<String[]> adminOnlyEndpoints = List.of(
                new String[]{"GET", "/api/webhooks"},
                new String[]{"POST", "/api/webhooks"},
                new String[]{"DELETE", "/api/webhooks/1"},
                new String[]{"POST", "/api/webhooks/1/test"},
                new String[]{"POST", "/api/sources"},
                new String[]{"PUT", "/api/sources/1"},
                new String[]{"PATCH", "/api/sources/1"},
                new String[]{"DELETE", "/api/sources/1"},
                new String[]{"POST", "/api/sources/probe"},
                new String[]{"POST", "/api/sources/opml/import"},
                new String[]{"POST", "/api/sources/fetch-now"},
                new String[]{"POST", "/api/sources/cleanup"},
                new String[]{"POST", "/api/sources/1/fetch"},
                new String[]{"PATCH", "/api/packs/ai_agent"},
                new String[]{"POST", "/api/items/ingest"},
                new String[]{"POST", "/api/items/reanalyze-batch"},
                new String[]{"POST", "/api/items/10/ask"},
                new String[]{"POST", "/api/items/10/reanalyze"},
                new String[]{"POST", "/api/digests/generate"}
        );
        for (String[] ep : adminOnlyEndpoints) {
            assertThat(runFilter(filter, ep[0], ep[1], null).getStatus())
                    .as("Anon " + ep[0] + " " + ep[1]).isEqualTo(401);
            assertThat(runFilter(filter, ep[0], ep[1], userJwt).getStatus())
                    .as("USER " + ep[0] + " " + ep[1]).isEqualTo(403);
            assertThat(runFilter(filter, ep[0], ep[1], adminJwt).getStatus())
                    .as("ADMIN " + ep[0] + " " + ep[1]).isEqualTo(200);
        }
    }

    @Test
    void mapsBilingualFieldsOntoItemCardAndDetailDtosAndSupportsBilingualSearch() {
        FathomQueryService service = new FathomQueryService(sourceMapper, itemMapper, analysisMapper, noteMapper);

        SourceEntity src = new SourceEntity();
        src.setId(1L);
        src.setPackCode("ai_agent");
        src.setName("Agent Radar");

        ItemEntity bilingualItem = new ItemEntity();
        bilingualItem.setId(501L);
        bilingualItem.setSourceId(1L);
        bilingualItem.setTitle("Lean 4 Formal Verification Toolkit");
        bilingualItem.setRawSummary("Original English summary");
        bilingualItem.setRawContent("Deep dive on formal proof tactics and compiler invariants.");
        bilingualItem.setCanonicalUrl("https://example.dev/lean4-verify");
        bilingualItem.setPublishedAt(OffsetDateTime.now().minusHours(1));

        ItemEntity legacyItem = new ItemEntity();
        legacyItem.setId(502L);
        legacyItem.setSourceId(1L);
        legacyItem.setTitle("Legacy English Only Item");
        legacyItem.setRawSummary("Legacy summary");
        legacyItem.setRawContent("Legacy content");
        legacyItem.setCanonicalUrl("https://example.dev/legacy");
        legacyItem.setPublishedAt(OffsetDateTime.now().minusHours(2));

        ItemAnalysisEntity bilingualAnalysis = new ItemAnalysisEntity();
        bilingualAnalysis.setItemId(501L);
        bilingualAnalysis.setVerdict("must_read");
        bilingualAnalysis.setScore(94);
        bilingualAnalysis.setOneLiner("Lean 4 形式化验证工具链，帮工程师自动检查关键算法不变量。");
        bilingualAnalysis.setTitleZh("Lean 4 形式化验证工具链发布");
        bilingualAnalysis.setTitleEn("Lean 4 Formal Verification Toolkit Released");
        bilingualAnalysis.setSummaryZh("Lean 4 形式化验证工具链，帮工程师自动检查关键算法不变量。");
        bilingualAnalysis.setSummaryEn("Lean 4 formal verification toolkit automating algorithm invariant checks.");
        bilingualAnalysis.setHighlightsZhJson(List.of("支持自动证明策略", "集成 CI 回归校验"));
        bilingualAnalysis.setHighlightsEnJson(List.of("Automated proof tactics", "CI regression integration"));
        bilingualAnalysis.setHighlightsJson(List.of("支持自动证明策略", "集成 CI 回归校验"));
        bilingualAnalysis.setTagsJson(List.of("lean4", "verification"));

        ItemAnalysisEntity legacyAnalysis = new ItemAnalysisEntity();
        legacyAnalysis.setItemId(502L);
        legacyAnalysis.setVerdict("skim");
        legacyAnalysis.setScore(62);
        legacyAnalysis.setOneLiner("Legacy one liner");
        legacyAnalysis.setHighlightsJson(List.of("Legacy highlight"));

        when(sourceMapper.selectList(any())).thenReturn(List.of(src));
        when(itemMapper.selectList(any())).thenReturn(List.of(bilingualItem, legacyItem));
        when(analysisMapper.selectList(any())).thenReturn(List.of(bilingualAnalysis, legacyAnalysis));

        // 1. Chinese query matches titleZh / summaryZh
        List<ItemCardDto> zhMatches = service.listFeed(null, null, null, null, null, "形式化验证", null, null, 20, null);
        assertThat(zhMatches).hasSize(1);
        ItemCardDto card = zhMatches.get(0);
        assertThat(card.id()).isEqualTo(501L);
        assertThat(card.titleZh()).isEqualTo("Lean 4 形式化验证工具链发布");
        assertThat(card.titleEn()).isEqualTo("Lean 4 Formal Verification Toolkit Released");
        assertThat(card.summaryZh()).contains("自动检查关键算法不变量");
        assertThat(card.summaryEn()).contains("automating algorithm invariant checks");
        assertThat(card.highlightsZh()).containsExactly("支持自动证明策略", "集成 CI 回归校验");
        assertThat(card.highlightsEn()).containsExactly("Automated proof tactics", "CI regression integration");
        assertThat(card.analysis().titleZh()).isEqualTo(card.titleZh());
        assertThat(card.analysis().highlightsEn()).containsExactlyElementsOf(card.highlightsEn());

        // 2. English query matches titleEn / summaryEn / tags / url, and intentionally ignores stray rawContent blobs
        List<ItemCardDto> enSummaryMatches = service.listFeed(null, null, null, null, null, "invariant checks", null, null, 20, null);
        assertThat(enSummaryMatches).extracting(ItemCardDto::id).containsExactly(501L);

        List<ItemCardDto> tagMatches = service.listFeed(null, null, null, null, null, "verification", null, null, 20, null);
        assertThat(tagMatches).extracting(ItemCardDto::id).containsExactly(501L);

        List<ItemCardDto> rawContentOnlyMatches = service.listFeed(null, null, null, null, null, "proof tactics", null, null, 20, null);
        assertThat(rawContentOnlyMatches).isEmpty();

        // 3. Legacy row maps null bilingual strings & empty highlight arrays cleanly
        List<ItemCardDto> allCards = service.listFeed(null, null, null, null, null, null, null, null, 20, null);
        ItemCardDto legacyCard = allCards.stream().filter(c -> c.id().equals(502L)).findFirst().orElseThrow();
        assertThat(legacyCard.titleZh()).isNull();
        assertThat(legacyCard.titleEn()).isNull();
        assertThat(legacyCard.summaryZh()).isNull();
        assertThat(legacyCard.summaryEn()).isNull();
        assertThat(legacyCard.highlightsZh()).isEmpty();
        assertThat(legacyCard.highlightsEn()).isEmpty();

        // 4. ItemDetailDto exposes identical bilingual fields on root & analysis
        when(itemMapper.selectById(501L)).thenReturn(bilingualItem);
        when(sourceMapper.selectById(1L)).thenReturn(src);
        when(analysisMapper.selectOne(any())).thenReturn(bilingualAnalysis);
        Optional<ItemDetailDto> detailOpt = service.getItemDetail(501L, null);
        assertThat(detailOpt).isPresent();
        ItemDetailDto detail = detailOpt.get();
        assertThat(detail.titleZh()).isEqualTo("Lean 4 形式化验证工具链发布");
        assertThat(detail.analysis().titleEn()).isEqualTo("Lean 4 Formal Verification Toolkit Released");
        assertThat(detail.analysis().highlightsZh()).containsExactly("支持自动证明策略", "集成 CI 回归校验");
    }

    @Test
    void breaksEqualScoreTiesByResonanceThenTractionRankThenPublishedAt() {
        FathomQueryService service = new FathomQueryService(sourceMapper, itemMapper, analysisMapper, noteMapper);

        SourceEntity src = new SourceEntity();
        src.setId(1L);
        src.setPackCode("ai_agent");
        src.setName("GitHub Radar");

        OffsetDateTime base = OffsetDateTime.parse("2026-12-16T12:00:00Z");

        // All 4 items have identical score 84, but tiny 27-star script is the NEWEST!
        // Traction tie-breaker MUST order: 112k stars > 60k stars > 400 HN pts (8000 rank) > 27 stars
        ItemEntity tinyNew = new ItemEntity();
        tinyNew.setId(601L);
        tinyNew.setSourceId(1L);
        tinyNew.setTitle("gmc (27 stars, newest)");
        tinyNew.setCanonicalUrl("https://github.com/indie/gmc");
        tinyNew.setMetadataJson(java.util.Map.of("stars", 27));
        tinyNew.setPublishedAt(base);
        tinyNew.setFetchedAt(base);

        ItemEntity massiveOlder = new ItemEntity();
        massiveOlder.setId(602L);
        massiveOlder.setSourceId(1L);
        massiveOlder.setTitle("open-design (112k stars, older)");
        massiveOlder.setCanonicalUrl("https://github.com/open-design/open-design");
        massiveOlder.setMetadataJson(java.util.Map.of("stars", 112_000));
        massiveOlder.setPublishedAt(base.minusHours(8));
        massiveOlder.setFetchedAt(base.minusHours(8));

        ItemEntity bigOlder = new ItemEntity();
        bigOlder.setId(603L);
        bigOlder.setSourceId(1L);
        bigOlder.setTitle("Multica (60k stars, older)");
        bigOlder.setCanonicalUrl("https://github.com/multica/multica");
        bigOlder.setMetadataJson(java.util.Map.of("stars", 60_000));
        bigOlder.setPublishedAt(base.minusHours(4));
        bigOlder.setFetchedAt(base.minusHours(4));

        ItemEntity hnMid = new ItemEntity();
        hnMid.setId(604L);
        hnMid.setSourceId(1L);
        hnMid.setTitle("HN Story (400 pts -> tractionRank 8000)");
        hnMid.setCanonicalUrl("https://example.dev/hn-story");
        hnMid.setMetadataJson(java.util.Map.of("hn_points", 400));
        hnMid.setPublishedAt(base.minusHours(6));
        hnMid.setFetchedAt(base.minusHours(6));

        List<ItemAnalysisEntity> analyses = List.of(601L, 602L, 603L, 604L).stream().map(itemId -> {
            ItemAnalysisEntity a = new ItemAnalysisEntity();
            a.setItemId(itemId);
            a.setVerdict("must_read");
            a.setScore(84);
            return a;
        }).toList();

        when(sourceMapper.selectList(any())).thenReturn(List.of(src));
        when(itemMapper.selectList(any())).thenReturn(List.of(tinyNew, bigOlder, hnMid, massiveOlder));
        when(analysisMapper.selectList(any())).thenReturn(analyses);

        List<ItemCardDto> feed = service.listFeed(null, null, null, null, null, null, null, null, 20, null, "score");
        assertThat(feed).extracting(ItemCardDto::id).containsExactly(602L, 603L, 604L, 601L);

        // Weekly top uses the exact same tie-breaker
        var weekly = service.getWeeklyTop(7, 10, null, null);
        assertThat(weekly.items()).extracting(ItemCardDto::id).containsExactly(602L, 603L, 604L, 601L);
    }

    @Test
    void excludesSkipFromStatsSummaryAndListPacksWhilePreservingPendingAndBookmarks() {
        FathomQueryService service = new FathomQueryService(sourceMapper, itemMapper, analysisMapper, noteMapper);

        SourceEntity agentSource = new SourceEntity();
        agentSource.setId(1L);
        agentSource.setPackCode("ai_agent");
        agentSource.setName("Agent Feed");
        agentSource.setEnabled(true);

        SourceEntity engSource = new SourceEntity();
        engSource.setId(2L);
        engSource.setPackCode("ai_engineering");
        engSource.setName("Eng Feed");
        engSource.setEnabled(true);

        SourceEntity ossSource = new SourceEntity();
        ossSource.setId(3L);
        ossSource.setPackCode("oss_design");
        ossSource.setName("OSS Feed");
        ossSource.setEnabled(false);

        OffsetDateTime now = OffsetDateTime.now();

        ItemEntity mustReadRecent = new ItemEntity();
        mustReadRecent.setId(1L);
        mustReadRecent.setSourceId(1L);
        mustReadRecent.setPublishedAt(now.minusHours(2));

        ItemEntity mustReadOld = new ItemEntity();
        mustReadOld.setId(2L);
        mustReadOld.setSourceId(1L);
        mustReadOld.setPublishedAt(now.minusDays(3));

        ItemEntity skimRecent = new ItemEntity();
        skimRecent.setId(3L);
        skimRecent.setSourceId(2L);
        skimRecent.setPublishedAt(now.minusHours(3));

        ItemEntity pendingRecent = new ItemEntity();
        pendingRecent.setId(4L);
        pendingRecent.setSourceId(2L);
        pendingRecent.setPublishedAt(now.minusHours(1));

        ItemEntity skipRecent = new ItemEntity();
        skipRecent.setId(5L);
        skipRecent.setSourceId(1L);
        skipRecent.setPublishedAt(now.minusHours(1));

        ItemEntity skipUpperBookmarked = new ItemEntity();
        skipUpperBookmarked.setId(6L);
        skipUpperBookmarked.setSourceId(2L);
        skipUpperBookmarked.setPublishedAt(now.minusDays(2));

        ItemEntity manualSkip = new ItemEntity();
        manualSkip.setId(7L);
        manualSkip.setSourceId(null);
        manualSkip.setMetadataJson(java.util.Map.of("pack_code", "ai_engineering"));
        manualSkip.setPublishedAt(now.minusHours(1));

        ItemEntity manualPending = new ItemEntity();
        manualPending.setId(8L);
        manualPending.setSourceId(null);
        manualPending.setMetadataJson(java.util.Map.of("pack_code", "oss_design"));
        manualPending.setPublishedAt(now.minusDays(4));

        ItemAnalysisEntity a1 = new ItemAnalysisEntity();
        a1.setItemId(1L);
        a1.setVerdict("must_read");
        a1.setScore(92);

        ItemAnalysisEntity a2 = new ItemAnalysisEntity();
        a2.setItemId(2L);
        a2.setVerdict("must_read");
        a2.setScore(85);

        ItemAnalysisEntity a3 = new ItemAnalysisEntity();
        a3.setItemId(3L);
        a3.setVerdict("skim");
        a3.setScore(65);

        ItemAnalysisEntity a5 = new ItemAnalysisEntity();
        a5.setItemId(5L);
        a5.setVerdict("skip");
        a5.setScore(20);

        ItemAnalysisEntity a6 = new ItemAnalysisEntity();
        a6.setItemId(6L);
        a6.setVerdict("SKIP");
        a6.setScore(15);

        ItemAnalysisEntity a7 = new ItemAnalysisEntity();
        a7.setItemId(7L);
        a7.setVerdict("skip");
        a7.setScore(10);

        UserNoteEntity readOld = new UserNoteEntity();
        readOld.setUserId(10L);
        readOld.setItemId(2L);
        readOld.setIsRead(true);
        readOld.setIsBookmarked(false);

        UserNoteEntity bookmarkedSkim = new UserNoteEntity();
        bookmarkedSkim.setUserId(10L);
        bookmarkedSkim.setItemId(3L);
        bookmarkedSkim.setIsRead(true);
        bookmarkedSkim.setIsBookmarked(true);

        UserNoteEntity bookmarkedSkip = new UserNoteEntity();
        bookmarkedSkip.setUserId(10L);
        bookmarkedSkip.setItemId(6L);
        bookmarkedSkip.setIsRead(false);
        bookmarkedSkip.setIsBookmarked(true);

        when(sourceMapper.selectList(any())).thenReturn(List.of(agentSource, engSource, ossSource));
        when(itemMapper.selectList(any())).thenReturn(List.of(
                mustReadRecent, mustReadOld, skimRecent, pendingRecent,
                skipRecent, skipUpperBookmarked, manualSkip, manualPending
        ));
        when(analysisMapper.selectList(any())).thenReturn(List.of(a1, a2, a3, a5, a6, a7));

        // Anonymous summary: 5 non-skip items (1,2,3,4,8), 3 today (1,3,4), 2 mustReadUnread (1,2), 0 bookmarked
        StatsSummaryDto anonStats = service.getStatsSummary(null);
        assertThat(anonStats.totalItems()).isEqualTo(5L);
        assertThat(anonStats.unreadItems()).isEqualTo(5L);
        assertThat(anonStats.todayItems()).isEqualTo(3L);
        assertThat(anonStats.bookmarkedItems()).isEqualTo(0L);
        assertThat(anonStats.mustReadUnread()).isEqualTo(2L);
        assertThat(anonStats.byPack()).containsExactly(
                new PackStatsDto("ai_agent", 2L, 2L),
                new PackStatsDto("ai_engineering", 2L, 2L),
                new PackStatsDto("oss_design", 1L, 1L)
        );
        assertThat(anonStats.bySource()).containsExactly(
                new SourceStatsDto(1L, "Agent Feed", "ai_agent", 2L, 2L),
                new SourceStatsDto(2L, "Eng Feed", "ai_engineering", 2L, 2L),
                new SourceStatsDto(3L, "OSS Feed", "oss_design", 0L, 0L)
        );

        // Authenticated summary: bookmarkedItems includes bookmarked SKIP (id=6), while all other counts exclude skip
        when(noteMapper.selectList(any())).thenReturn(List.of(readOld, bookmarkedSkim, bookmarkedSkip));
        StatsSummaryDto userStats = service.getStatsSummary(10L);
        assertThat(userStats.totalItems()).isEqualTo(5L);
        assertThat(userStats.unreadItems()).isEqualTo(3L);
        assertThat(userStats.todayItems()).isEqualTo(3L);
        assertThat(userStats.bookmarkedItems()).isEqualTo(2L);
        assertThat(userStats.mustReadUnread()).isEqualTo(1L);
        assertThat(userStats.byPack()).containsExactly(
                new PackStatsDto("ai_agent", 2L, 1L),
                new PackStatsDto("ai_engineering", 2L, 1L),
                new PackStatsDto("oss_design", 1L, 1L)
        );
        assertThat(userStats.bySource()).containsExactly(
                new SourceStatsDto(1L, "Agent Feed", "ai_agent", 2L, 1L),
                new SourceStatsDto(2L, "Eng Feed", "ai_engineering", 2L, 1L),
                new SourceStatsDto(3L, "OSS Feed", "oss_design", 0L, 0L)
        );

        // listPacks itemCount excludes skip/SKIP and matches byPack[].total
        List<PackSummary> packs = service.listPacks();
        assertThat(packs).extracting(PackSummary::code, PackSummary::itemCount).containsExactly(
                org.assertj.core.groups.Tuple.tuple("ai_agent", 2L),
                org.assertj.core.groups.Tuple.tuple("ai_engineering", 2L),
                org.assertj.core.groups.Tuple.tuple("oss_design", 1L)
        );
    }

    private MockHttpServletResponse runFilter(AdminAuthFilter filter, String method, String path, String bearerToken) throws Exception {
        MockHttpServletRequest req = new MockHttpServletRequest(method, path);
        if (bearerToken != null) {
            req.addHeader("Authorization", "Bearer " + bearerToken);
        }
        MockHttpServletResponse res = new MockHttpServletResponse();
        filter.doFilter(req, res, new MockFilterChain());
        return res;
    }
}
