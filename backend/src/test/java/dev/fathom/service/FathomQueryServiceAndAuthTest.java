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
import dev.fathom.dto.ApiDtos.StatsSummaryDto;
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
                "/api/stats/summary",
                "/api/sources",
                "/api/sources/opml/export",
                "/api/packs",
                "/api/digests"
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
                new String[]{"POST", "/api/sources/1/fetch"},
                new String[]{"PATCH", "/api/packs/ai_agent"},
                new String[]{"POST", "/api/items/ingest"},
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
