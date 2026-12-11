package dev.fathom.dto;

import dev.fathom.entity.ItemAnalysisEntity;
import dev.fathom.entity.ItemEntity;
import dev.fathom.entity.SourceEntity;
import dev.fathom.entity.UserNoteEntity;
import dev.fathom.model.SecurityReport;
import jakarta.validation.constraints.NotBlank;

import java.time.OffsetDateTime;
import java.util.List;
import java.util.Map;

public final class ApiDtos {

    private ApiDtos() {}

    public record LoginRequest(@NotBlank String password) {}

    public record LoginResponse(String token, String expiresAt, boolean authenticated) {}

    public record AuthStatusResponse(boolean authenticated, String role, String expiresAt) {}

    public record IngestUrlRequest(
            @NotBlank String url,
            String packCode,
            String contentType
    ) {}

    public record UpdateNoteRequest(
            Boolean isBookmarked,
            Boolean isRead,
            String noteMarkdown
    ) {}

    public record CreateSourceRequest(
            @NotBlank String packCode,
            @NotBlank String sourceType,
            @NotBlank String name,
            @NotBlank String endpoint,
            Map<String, Object> configJson,
            Integer fetchIntervalMin,
            Boolean enabled
    ) {}

    public record UpdateSourceRequest(
            String name,
            String endpoint,
            Map<String, Object> configJson,
            Integer fetchIntervalMin,
            Boolean enabled
    ) {}

    public record TogglePackRequest(boolean enabled) {}

    public record FetchRunSummary(
            boolean triggered,
            boolean alreadyRunning,
            int sourcesProcessed,
            int itemsDiscovered,
            int itemsAnalyzed,
            List<String> errors
    ) {}

    public record PackSummary(
            String code,
            String name,
            String subtitle,
            int totalSources,
            int enabledSources,
            long itemCount,
            boolean enabled
    ) {}

    public record ItemCardDto(
            Long id,
            Long sourceId,
            String sourceName,
            String packCode,
            String canonicalUrl,
            String contentType,
            String provenance,
            String title,
            String author,
            String rawSummary,
            Map<String, Object> metadata,
            String status,
            OffsetDateTime publishedAt,
            OffsetDateTime fetchedAt,
            AnalysisDto analysis,
            NoteDto note
    ) {}

    public record ItemDetailDto(
            Long id,
            Long sourceId,
            String sourceName,
            String packCode,
            String canonicalUrl,
            String contentType,
            String provenance,
            String title,
            String author,
            String rawSummary,
            String rawContent,
            Map<String, Object> metadata,
            String status,
            OffsetDateTime publishedAt,
            OffsetDateTime fetchedAt,
            AnalysisDto analysis,
            NoteDto note
    ) {}

    public record AnalysisDto(
            String oneLiner,
            String verdict,
            Integer score,
            List<String> highlights,
            String fitScenarios,
            List<String> tags,
            SecurityReport securityReport,
            String modelName,
            OffsetDateTime analyzedAt
    ) {
        public static AnalysisDto from(ItemAnalysisEntity entity) {
            if (entity == null) return null;
            return new AnalysisDto(
                    entity.getOneLiner(),
                    entity.getVerdict(),
                    entity.getScore(),
                    entity.getHighlightsJson(),
                    entity.getFitScenarios(),
                    entity.getTagsJson(),
                    entity.getSecurityReportJson(),
                    entity.getModelName(),
                    entity.getAnalyzedAt()
            );
        }
    }

    public record NoteDto(
            boolean isBookmarked,
            boolean isRead,
            String noteMarkdown,
            OffsetDateTime updatedAt
    ) {
        public static NoteDto from(UserNoteEntity entity) {
            if (entity == null) {
                return new NoteDto(false, false, "", null);
            }
            return new NoteDto(
                    Boolean.TRUE.equals(entity.getIsBookmarked()),
                    Boolean.TRUE.equals(entity.getIsRead()),
                    entity.getNoteMarkdown() != null ? entity.getNoteMarkdown() : "",
                    entity.getUpdatedAt()
            );
        }
    }

    public static ItemCardDto toCard(ItemEntity item, SourceEntity source, ItemAnalysisEntity analysis, UserNoteEntity note) {
        return new ItemCardDto(
                item.getId(),
                item.getSourceId(),
                source != null ? source.getName() : "Manual Ingest",
                source != null ? source.getPackCode() : String.valueOf(item.getMetadataJson().getOrDefault("pack_code", "ai_agent")),
                item.getCanonicalUrl(),
                item.getContentType(),
                item.getProvenance(),
                item.getTitle(),
                item.getAuthor(),
                item.getRawSummary(),
                item.getMetadataJson(),
                item.getStatus(),
                item.getPublishedAt(),
                item.getFetchedAt(),
                AnalysisDto.from(analysis),
                NoteDto.from(note)
        );
    }

    public static ItemDetailDto toDetail(ItemEntity item, SourceEntity source, ItemAnalysisEntity analysis, UserNoteEntity note) {
        return new ItemDetailDto(
                item.getId(),
                item.getSourceId(),
                source != null ? source.getName() : "Manual Ingest",
                source != null ? source.getPackCode() : String.valueOf(item.getMetadataJson().getOrDefault("pack_code", "ai_agent")),
                item.getCanonicalUrl(),
                item.getContentType(),
                item.getProvenance(),
                item.getTitle(),
                item.getAuthor(),
                item.getRawSummary(),
                item.getRawContent(),
                item.getMetadataJson(),
                item.getStatus(),
                item.getPublishedAt(),
                item.getFetchedAt(),
                AnalysisDto.from(analysis),
                NoteDto.from(note)
        );
    }
}
