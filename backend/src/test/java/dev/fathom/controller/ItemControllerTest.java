package dev.fathom.controller;

import dev.fathom.dto.ApiDtos.ReanalyzeBatchRequest;
import dev.fathom.dto.ApiDtos.ReanalyzeBatchResponse;
import dev.fathom.service.FathomQueryService;
import dev.fathom.service.ItemQaService;
import dev.fathom.service.PipelineOrchestrator;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.mock.web.MockHttpServletRequest;

import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

@ExtendWith(MockitoExtension.class)
class ItemControllerTest {

    @Mock
    private FathomQueryService queryService;
    @Mock
    private PipelineOrchestrator orchestrator;
    @Mock
    private ItemQaService itemQaService;

    @Test
    void parsesValidPositiveDaysAndGracefullyIgnoresInvalidValues() {
        assertThat(ItemController.parsePositiveInt("1")).isEqualTo(1);
        assertThat(ItemController.parsePositiveInt(" 7 ")).isEqualTo(7);
        assertThat(ItemController.parsePositiveInt("30")).isEqualTo(30);
        assertThat(ItemController.parsePositiveInt("0")).isNull();
        assertThat(ItemController.parsePositiveInt("-3")).isNull();
        assertThat(ItemController.parsePositiveInt("abc")).isNull();
        assertThat(ItemController.parsePositiveInt("3.5")).isNull();
        assertThat(ItemController.parsePositiveInt("")).isNull();
        assertThat(ItemController.parsePositiveInt(null)).isNull();
    }

    @Test
    void forwardsTagOffsetLimitDaysClusterAndExcludeSkipToQueryService() {
        ItemController controller = new ItemController(queryService, orchestrator, itemQaService);
        when(queryService.listFeed(
                any(), any(), any(), any(), any(), any(),
                any(), any(), eq(100), any(), eq("score"),
                eq(7), eq(Boolean.TRUE), eq("mcp"), eq(20), eq(Boolean.FALSE)
        )).thenReturn(List.of());

        controller.listItems(
                "ai_agent", null, null, null, null, "mcp", null,
                null, null, null, null,
                "7", true, "score", 100, 20, false,
                new MockHttpServletRequest("GET", "/api/items")
        );

        verify(queryService).listFeed(
                "ai_agent", null, null, null, null, null,
                null, null, 100, null, "score",
                7, Boolean.TRUE, "mcp", 20, Boolean.FALSE
        );
    }

    @Test
    void defaultsAndClampsLimitAndOffsetWhileIgnoringInvalidDays() {
        ItemController controller = new ItemController(queryService, orchestrator, itemQaService);
        when(queryService.listFeed(
                any(), any(), any(), any(), any(), any(),
                any(), any(), eq(40), any(), eq("score"),
                eq(null), eq(null), eq(null), eq(0), eq(Boolean.TRUE)
        )).thenReturn(List.of());

        controller.listItems(
                null, null, null, null, null, null, null,
                null, null, null, null,
                "not-a-number", false, "score", null, null, null,
                new MockHttpServletRequest("GET", "/api/items")
        );

        verify(queryService).listFeed(
                null, null, null, null, null, null,
                null, null, 40, null, "score",
                null, null, null, 0, Boolean.TRUE
        );

        when(queryService.listFeed(
                any(), any(), any(), any(), any(), any(),
                any(), any(), eq(100), any(), eq("score"),
                eq(null), eq(null), eq(null), eq(0), eq(Boolean.TRUE)
        )).thenReturn(List.of());

        controller.listItems(
                null, null, null, null, null, null, null,
                null, null, null, null,
                null, false, "score", 500, -15, true,
                new MockHttpServletRequest("GET", "/api/items")
        );

        verify(queryService).listFeed(
                null, null, null, null, null, null,
                null, null, 100, null, "score",
                null, null, null, 0, Boolean.TRUE
        );
    }

    @Test
    void forwardsReanalyzeBatchRequestAndHandlesNullBody() {
        ItemController controller = new ItemController(queryService, orchestrator, itemQaService);
        ReanalyzeBatchResponse expected = new ReanalyzeBatchResponse(10, 8, 8, 0, 12, 12, List.of());
        when(orchestrator.reanalyzeBatch(10, 60, true, true)).thenReturn(expected);
        when(orchestrator.reanalyzeBatch(null, null, null, null))
                .thenReturn(new ReanalyzeBatchResponse(8, 0, 0, 0, 0, 0, List.of()));

        ReanalyzeBatchResponse response = controller.reanalyzeBatch(new ReanalyzeBatchRequest(10, 60, true, true));
        assertThat(response).isEqualTo(expected);
        verify(orchestrator).reanalyzeBatch(10, 60, true, true);

        ReanalyzeBatchResponse defaultResp = controller.reanalyzeBatch(null);
        assertThat(defaultResp.processed()).isZero();
        verify(orchestrator).reanalyzeBatch(null, null, null, null);
    }
}
