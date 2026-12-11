package dev.fathom.service;

import dev.fathom.config.FathomProperties;
import dev.fathom.dto.ApiDtos.AskItemResponse;
import dev.fathom.entity.ItemAnalysisEntity;
import dev.fathom.entity.ItemEntity;
import dev.fathom.mapper.ItemAnalysisMapper;
import dev.fathom.mapper.ItemMapper;
import dev.fathom.model.SecurityReport;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.web.client.RestClient;

import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;

@ExtendWith(MockitoExtension.class)
class ItemQaServiceTest {

    @Mock
    private ItemMapper itemMapper;
    @Mock
    private ItemAnalysisMapper analysisMapper;

    private ItemQaService createFallbackQaService() {
        FathomProperties props = new FathomProperties();
        props.getLlm().setApiKey("");
        return new ItemQaService(props, itemMapper, analysisMapper, RestClient.builder().build());
    }

    @Test
    void extractiveFallbackAnswersContentAndSecurityQuestionsGroundedInContext() {
        ItemQaService qaService = createFallbackQaService();

        ItemEntity item = new ItemEntity();
        item.setId(5L);
        item.setTitle("pg-branch — Copy-on-Write PostgreSQL Dev Branches");
        item.setCanonicalUrl("https://github.com/oss-radar/pg-branch-cli");
        item.setContentType("repo");
        item.setProvenance("community");
        item.setRawSummary("Zero-daemon CLI using APFS and ZFS copy-on-write snapshots.");
        item.setRawContent("""
                # pg-branch
                Switch database state as fast as git checkout.
                Uses clonefile on macOS APFS and reflink on Linux XFS/Btrfs for sub-second cloning.
                Detects destructive table locks before running Flyway migrations.
                """);
        item.setMetadataJson(Map.of("language", "Rust"));

        SecurityReport sec = new SecurityReport();
        sec.setRiskLevel("low");
        sec.setHasSkillMd(false);

        ItemAnalysisEntity analysis = new ItemAnalysisEntity();
        analysis.setVerdict("must_read");
        analysis.setScore(88);
        analysis.setOneLiner("Fast single-binary Postgres branching using OS copy-on-write primitives.");
        analysis.setHighlightsJson(List.of("Zero background daemon required."));
        analysis.setFitScenarios("Backend engineers needing fast local Postgres schema branching.");
        analysis.setSecurityReportJson(sec);

        AskItemResponse macOsAnswer = qaService.answer(item, analysis, "How does it work on macOS APFS?");
        assertThat(macOsAnswer.modelName()).isEqualTo(ItemQaService.FALLBACK_MODEL_NAME);
        assertThat(macOsAnswer.answer())
                .contains("clonefile on macOS APFS")
                .contains("pg-branch");

        AskItemResponse securityAnswer = qaService.answer(item, analysis, "Is this safe? What is the security risk?");
        assertThat(securityAnswer.modelName()).isEqualTo(ItemQaService.FALLBACK_MODEL_NAME);
        assertThat(securityAnswer.answer()).contains("Security scan risk level: low");
    }
}
