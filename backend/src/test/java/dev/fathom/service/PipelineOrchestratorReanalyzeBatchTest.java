package dev.fathom.service;

import dev.fathom.config.FathomProperties;
import dev.fathom.dto.ApiDtos.ReanalyzeBatchResponse;
import dev.fathom.entity.ItemAnalysisEntity;
import dev.fathom.entity.ItemEntity;
import dev.fathom.mapper.ItemAnalysisMapper;
import dev.fathom.mapper.ItemMapper;
import dev.fathom.mapper.SourceMapper;
import dev.fathom.service.analyzer.VerificationAnalyzer;
import dev.fathom.service.github.GitHubInspector;
import dev.fathom.storage.SnapshotStorage;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.web.client.RestClient;

import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;

@ExtendWith(MockitoExtension.class)
class PipelineOrchestratorReanalyzeBatchTest {

    @Mock
    private SourceMapper sourceMapper;
    @Mock
    private ItemMapper itemMapper;
    @Mock
    private ItemAnalysisMapper analysisMapper;
    @Mock
    private GitHubInspector gitHubInspector;
    @Mock
    private VerificationAnalyzer verificationAnalyzer;
    @Mock
    private SnapshotStorage snapshotStorage;

    private PipelineOrchestrator createOrchestrator() {
        return new PipelineOrchestrator(
                new FathomProperties(),
                sourceMapper,
                itemMapper,
                analysisMapper,
                List.of(),
                gitHubInspector,
                verificationAnalyzer,
                snapshotStorage,
                RestClient.builder().build()
        );
    }

    @Test
    void detectsChineseCharactersAndClampsBatchParameters() {
        assertThat(PipelineOrchestrator.containsChinese("用于 Worktree 并行编码的 MCP 执行框架。")).isTrue();
        assertThat(PipelineOrchestrator.containsChinese("中文")).isTrue();
        assertThat(PipelineOrchestrator.containsChinese("A fast MCP execution harness in Rust")).isFalse();
        assertThat(PipelineOrchestrator.containsChinese("")).isFalse();
        assertThat(PipelineOrchestrator.containsChinese(null)).isFalse();

        assertThat(PipelineOrchestrator.normalizeBatchLimit(null)).isEqualTo(8);
        assertThat(PipelineOrchestrator.normalizeBatchLimit(0)).isEqualTo(1);
        assertThat(PipelineOrchestrator.normalizeBatchLimit(100)).isEqualTo(25);
        assertThat(PipelineOrchestrator.normalizeMinScore(null)).isEqualTo(50);
        assertThat(PipelineOrchestrator.normalizeMinScore(-10)).isEqualTo(0);
        assertThat(PipelineOrchestrator.normalizeMinScore(120)).isEqualTo(100);
    }

    @Test
    void reanalyzesTopScoringNonChineseItemsAndComputesExactRemainingCount() {
        PipelineOrchestrator orchestrator = createOrchestrator();

        ItemEntity chineseItem = new ItemEntity();
        chineseItem.setId(1L);
        chineseItem.setTitle("Already Chinese");

        ItemEntity engHigh = new ItemEntity();
        engHigh.setId(2L);
        engHigh.setTitle("High Score English");

        ItemEntity engMid = new ItemEntity();
        engMid.setId(3L);
        engMid.setTitle("Mid Score English");

        ItemEntity engThird = new ItemEntity();
        engThird.setId(4L);
        engThird.setTitle("Third Score English");

        ItemEntity engLow = new ItemEntity();
        engLow.setId(5L);
        engLow.setTitle("Below Threshold English");

        ItemAnalysisEntity aChinese = new ItemAnalysisEntity();
        aChinese.setId(101L);
        aChinese.setItemId(1L);
        aChinese.setScore(98);
        aChinese.setOneLiner("解决多 Agent 并行编排延迟问题，吞吐提升 2.3 倍。");

        ItemAnalysisEntity aEngHigh = new ItemAnalysisEntity();
        aEngHigh.setId(102L);
        aEngHigh.setItemId(2L);
        aEngHigh.setScore(92);
        aEngHigh.setOneLiner("Sandboxed MCP runtime for agent workflows.");

        ItemAnalysisEntity aEngMid = new ItemAnalysisEntity();
        aEngMid.setId(103L);
        aEngMid.setItemId(3L);
        aEngMid.setScore(78);
        aEngMid.setOneLiner("Zero-copy inference kernel for MoE models.");

        ItemAnalysisEntity aEngThird = new ItemAnalysisEntity();
        aEngThird.setId(104L);
        aEngThird.setItemId(4L);
        aEngThird.setScore(65);
        aEngThird.setOneLiner("Context window evaluation benchmark suite.");

        ItemAnalysisEntity aEngLow = new ItemAnalysisEntity();
        aEngLow.setId(105L);
        aEngLow.setItemId(5L);
        aEngLow.setScore(35);
        aEngLow.setOneLiner("Low score PR post.");

        when(itemMapper.selectList(null)).thenReturn(List.of(chineseItem, engHigh, engMid, engThird, engLow));
        when(analysisMapper.selectList(null)).thenReturn(List.of(aChinese, aEngHigh, aEngMid, aEngThird, aEngLow));
        when(analysisMapper.selectOne(any())).thenReturn(aEngHigh, aEngMid);
        when(analysisMapper.updateById(any(ItemAnalysisEntity.class))).thenReturn(1);
        when(itemMapper.updateById(any(ItemEntity.class))).thenReturn(1);

        when(verificationAnalyzer.analyze(engHigh)).thenAnswer(inv -> {
            ItemAnalysisEntity updated = new ItemAnalysisEntity();
            updated.setItemId(2L);
            updated.setScore(93);
            updated.setOneLiner("面向 Agent 工具链的沙箱 MCP 运行时，隔离高危命令执行。");
            return updated;
        });
        when(verificationAnalyzer.analyze(engMid)).thenAnswer(inv -> {
            ItemAnalysisEntity updated = new ItemAnalysisEntity();
            updated.setItemId(3L);
            updated.setScore(80);
            updated.setOneLiner("面向 MoE 模型的零拷贝推理内核，显著降低首字延迟。");
            return updated;
        });

        ReanalyzeBatchResponse result = orchestrator.reanalyzeBatch(2, 50, true);

        assertThat(result.processed()).isEqualTo(2);
        assertThat(result.updated()).isEqualTo(2);
        assertThat(result.remaining()).isEqualTo(1); // Only engThird (score 65) still non-Chinese >= 50
        assertThat(result.errors()).isEmpty();
        verify(verificationAnalyzer).analyze(engHigh);
        verify(verificationAnalyzer).analyze(engMid);
        verify(verificationAnalyzer, never()).analyze(chineseItem);
        verify(verificationAnalyzer, never()).analyze(engThird);
        verify(verificationAnalyzer, never()).analyze(engLow);
    }

    @Test
    void supportsOnlyNonChineseFalseAndCapturesPerItemErrorsWithoutAborting() {
        PipelineOrchestrator orchestrator = createOrchestrator();

        ItemEntity itemA = new ItemEntity();
        itemA.setId(10L);
        itemA.setTitle("Item A");

        ItemEntity itemB = new ItemEntity();
        itemB.setId(11L);
        itemB.setTitle("Item B");

        ItemEntity itemC = new ItemEntity();
        itemC.setId(12L);
        itemC.setTitle("Item C");

        ItemAnalysisEntity aA = new ItemAnalysisEntity();
        aA.setId(201L);
        aA.setItemId(10L);
        aA.setScore(90);
        aA.setOneLiner("已有中文摘要的高分条目。");

        ItemAnalysisEntity aB = new ItemAnalysisEntity();
        aB.setId(202L);
        aB.setItemId(11L);
        aB.setScore(80);
        aB.setOneLiner("English summary B");

        ItemAnalysisEntity aC = new ItemAnalysisEntity();
        aC.setId(203L);
        aC.setItemId(12L);
        aC.setScore(70);
        aC.setOneLiner("English summary C");

        when(itemMapper.selectList(null)).thenReturn(List.of(itemA, itemB, itemC));
        when(analysisMapper.selectList(null)).thenReturn(List.of(aA, aB, aC));
        when(analysisMapper.selectOne(any())).thenReturn(aA);
        when(analysisMapper.updateById(any(ItemAnalysisEntity.class))).thenReturn(1);
        when(itemMapper.updateById(any(ItemEntity.class))).thenReturn(1);

        when(verificationAnalyzer.analyze(itemA)).thenAnswer(inv -> {
            ItemAnalysisEntity updated = new ItemAnalysisEntity();
            updated.setItemId(10L);
            updated.setScore(91);
            updated.setOneLiner("更新后的中文摘要 A。");
            return updated;
        });
        when(verificationAnalyzer.analyze(itemB)).thenThrow(new RuntimeException("LLM upstream timeout"));

        ReanalyzeBatchResponse result = orchestrator.reanalyzeBatch(2, 50, false);

        assertThat(result.processed()).isEqualTo(2);
        assertThat(result.updated()).isEqualTo(1);
        assertThat(result.remaining()).isEqualTo(1); // itemC not yet processed
        assertThat(result.errors()).hasSize(1);
        assertThat(result.errors().get(0)).contains("Item 11").contains("LLM upstream timeout");
    }
}
