package dev.fathom.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import dev.fathom.auth.AdminAuthFilter;
import dev.fathom.auth.AdminTokenService;
import dev.fathom.config.FathomProperties;
import dev.fathom.dto.ApiDtos.ItemCardDto;
import dev.fathom.dto.ApiDtos.MarkReadRequest;
import dev.fathom.dto.ApiDtos.MarkReadResponse;
import dev.fathom.dto.ApiDtos.StatsSummaryDto;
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
import org.springframework.mock.web.MockFilterChain;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;

import java.time.OffsetDateTime;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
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
    void filtersBySourceIdAndUnreadOnlyAndComputesStatsSummary() {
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

        UserNoteEntity note2 = new UserNoteEntity();
        note2.setId(99L);
        note2.setItemId(20L);
        note2.setIsRead(true);
        note2.setIsBookmarked(true);

        when(sourceMapper.selectList(any())).thenReturn(List.of(src1, src2));
        when(itemMapper.selectList(any())).thenReturn(List.of(item1, item2));
        when(analysisMapper.selectList(any())).thenReturn(List.of(a1));
        when(noteMapper.selectList(any())).thenReturn(List.of(note2));

        List<ItemCardDto> bySource = service.listFeed(null, 2L, null, null, null, null, null, null, 50);
        assertThat(bySource).hasSize(1);
        assertThat(bySource.get(0).id()).isEqualTo(20L);

        List<ItemCardDto> unreadOnly = service.listFeed(null, null, null, null, null, null, null, true, 50);
        assertThat(unreadOnly).hasSize(1);
        assertThat(unreadOnly.get(0).id()).isEqualTo(10L);

        StatsSummaryDto stats = service.getStatsSummary();
        assertThat(stats.totalItems()).isEqualTo(2);
        assertThat(stats.unreadItems()).isEqualTo(1);
        assertThat(stats.bookmarkedItems()).isEqualTo(1);
        assertThat(stats.todayItems()).isEqualTo(1);
        assertThat(stats.mustReadUnread()).isEqualTo(1);
        assertThat(stats.bySource()).hasSize(2);
        assertThat(stats.bySource().get(0).unread()).isEqualTo(1);
        assertThat(stats.bySource().get(1).unread()).isEqualTo(0);

        when(noteMapper.insert(any(UserNoteEntity.class))).thenReturn(1);
        MarkReadResponse markReadRes = service.markItemsRead(new MarkReadRequest("ai_agent", null, null, true));
        assertThat(markReadRes.updatedCount()).isEqualTo(1);
        verify(noteMapper, times(1)).insert(any(UserNoteEntity.class));
    }

    @Test
    void adminAuthFilterProtectsGetWebhooksWhileKeepingPublicGetsOpen() throws Exception {
        FathomProperties props = new FathomProperties();
        AdminTokenService tokenService = new AdminTokenService(props, new ObjectMapper());
        AdminAuthFilter filter = new AdminAuthFilter(tokenService, new ObjectMapper());

        // GET /api/webhooks without token -> 401
        MockHttpServletRequest unauthWebhookReq = new MockHttpServletRequest("GET", "/api/webhooks");
        MockHttpServletResponse unauthWebhookRes = new MockHttpServletResponse();
        filter.doFilter(unauthWebhookReq, unauthWebhookRes, new MockFilterChain());
        assertThat(unauthWebhookRes.getStatus()).isEqualTo(401);

        // GET /api/webhooks with valid Admin token -> 200
        String jwt = tokenService.issueAdminToken().token();
        MockHttpServletRequest authWebhookReq = new MockHttpServletRequest("GET", "/api/webhooks");
        authWebhookReq.addHeader("Authorization", "Bearer " + jwt);
        MockHttpServletResponse authWebhookRes = new MockHttpServletResponse();
        filter.doFilter(authWebhookReq, authWebhookRes, new MockFilterChain());
        assertThat(authWebhookRes.getStatus()).isEqualTo(200);

        // Public GETs remain open without token
        for (String publicPath : List.of("/api/stats/summary", "/api/digests", "/api/sources/opml/export")) {
            MockHttpServletRequest req = new MockHttpServletRequest("GET", publicPath);
            MockHttpServletResponse res = new MockHttpServletResponse();
            filter.doFilter(req, res, new MockFilterChain());
            assertThat(res.getStatus()).isEqualTo(200);
        }
    }
}
