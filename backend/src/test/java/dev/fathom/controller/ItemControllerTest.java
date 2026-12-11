package dev.fathom.controller;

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
    void forwardsDaysAndExcludeSkipToQueryService() {
        ItemController controller = new ItemController(queryService, orchestrator, itemQaService);
        when(queryService.listFeed(any(), any(), any(), any(), any(), any(), any(), any(), eq(100), any(), eq("score"), eq(7), eq(Boolean.TRUE)))
                .thenReturn(List.of());

        controller.listItems(
                "ai_agent", null, null, null, null, null,
                null, null, null, null,
                "7", true, "score", 100,
                new MockHttpServletRequest("GET", "/api/items")
        );

        verify(queryService).listFeed(
                "ai_agent", null, null, null, null, null,
                null, null, 100, null, "score",
                7, Boolean.TRUE
        );
    }

    @Test
    void ignoresInvalidDaysWithoutErrorWhenCallingListItems() {
        ItemController controller = new ItemController(queryService, orchestrator, itemQaService);
        when(queryService.listFeed(any(), any(), any(), any(), any(), any(), any(), any(), eq(100), any(), eq("score"), eq(null), eq(null)))
                .thenReturn(List.of());

        controller.listItems(
                null, null, null, null, null, null,
                null, null, null, null,
                "not-a-number", false, "score", 100,
                new MockHttpServletRequest("GET", "/api/items")
        );

        verify(queryService).listFeed(
                null, null, null, null, null, null,
                null, null, 100, null, "score",
                null, null
        );
    }
}
