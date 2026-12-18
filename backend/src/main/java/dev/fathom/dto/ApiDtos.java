package dev.fathom.dto;

import dev.fathom.entity.DailyDigestEntity;
import dev.fathom.entity.ItemAnalysisEntity;
import dev.fathom.entity.ItemEntity;
import dev.fathom.entity.SourceEntity;
import dev.fathom.entity.UserNoteEntity;
import dev.fathom.model.SecurityReport;
import dev.fathom.service.EventClustering;
import jakarta.validation.constraints.NotBlank;

import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.Map;

public final class ApiDtos {

    private ApiDtos() {}

    public record LoginRequest(@NotBlank String password) {}

    public record UserProfileDto(
            Long id,
            String username,
            String displayName,
            String avatarUrl,
            String role
    ) {}

    public record LoginResponse(
            String token,
            UserProfileDto user,
            long expiresInSeconds,
            String expiresAt,
            boolean authenticated
    ) {}

    public record AuthStatusResponse(
            boolean authenticated,
            boolean githubOAuthEnabled,
            UserProfileDto user,
            String role,
            String expiresAt
    ) {}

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

    public record MarkReadRequest(
            String packCode,
            Long sourceId,
            List<Long> itemIds,
            Boolean read
    ) {}

    public record MarkReadResponse(int updatedCount) {}

    public record PackStatsDto(
            String packCode,
            long total,
            long unread
    ) {}

    public record SourceStatsDto(
            Long sourceId,
            String sourceName,
            String packCode,
            long total,
            long unread
    ) {}

    public record StatsSummaryDto(
            long totalItems,
            long unreadItems,
            long bookmarkedItems,
            long todayItems,
            long mustReadUnread,
            List<PackStatsDto> byPack,
            List<SourceStatsDto> bySource
    ) {}

    public record TagStatDto(
            String tag,
            long count
    ) {}

    public record ReanalyzeBatchRequest(
            Integer limit,
            Integer minScore,
            Boolean onlyNonChinese,
            Boolean onlyMissingBilingual
    ) {
        public ReanalyzeBatchRequest(Integer limit, Integer minScore, Boolean onlyNonChinese) {
            this(limit, minScore, onlyNonChinese, null);
        }
    }

    public record ReanalyzeBatchResponse(
            int requested,
            int processed,
            int updated,
            int failed,
            long remaining,
            long remainingMissingBilingual,
            List<String> errors
    ) {}

    public record CleanupItemsRequest(
            Integer olderThanDays
    ) {}

    public record CleanupItemsResponse(
            int deletedItems,
            int olderThanDays
    ) {}

    public record ProbeSourceRequest(@NotBlank String url) {}

    public record ProbePreviewItem(
            String title,
            String url,
            OffsetDateTime publishedAt
    ) {}

    public record ProbeSourceResponse(
            String inputUrl,
            String feedUrl,
            String title,
            String feedType,
            List<ProbePreviewItem> previewItems
    ) {}

    public record OpmlImportRequest(
            @NotBlank String opmlXml,
            String defaultPackCode
    ) {}

    public record OpmlImportResponse(
            int importedCount,
            int skippedCount,
            List<SourceEntity> sources
    ) {}

    public record GenerateDigestRequest(
            Integer hours,
            Boolean push
    ) {}

    public record DailyDigestDto(
            Long id,
            LocalDate digestDate,
            String title,
            String summaryMarkdown,
            int itemCount,
            int mustReadCount,
            List<Map<String, Object>> topItems,
            OffsetDateTime pushedAt,
            OffsetDateTime createdAt
    ) {
        public static DailyDigestDto from(DailyDigestEntity entity) {
            return new DailyDigestDto(
                    entity.getId(),
                    entity.getDigestDate(),
                    entity.getTitle(),
                    entity.getSummaryMarkdown(),
                    entity.getItemCount() != null ? entity.getItemCount() : 0,
                    entity.getMustReadCount() != null ? entity.getMustReadCount() : 0,
                    entity.getTopItemsJson() != null ? entity.getTopItemsJson() : List.of(),
                    entity.getPushedAt(),
                    entity.getCreatedAt()
            );
        }
    }

    public record WeeklyPackCountDto(
            String packCode,
            long count
    ) {}

    public record WeeklyTopDto(
            int days,
            int limit,
            String pack,
            OffsetDateTime weekStart,
            OffsetDateTime weekEnd,
            OffsetDateTime generatedAt,
            long totalSignals,
            long mustReadCount,
            long analyzedCount,
            List<WeeklyPackCountDto> packBreakdown,
            List<ItemCardDto> items
    ) {}

    public record ModelCategoryCountDto(
            String code,
            int count
    ) {}

    public record ModelCatalogItemDto(
            String slug,
            String name,
            String vendor,
            String vendorBadge,
            String vendorColor,
            String releasedAt,
            boolean isNew,
            String category,
            List<String> categories,
            String accessType,
            boolean hasFreeTier,
            String pricingTier,
            String officialUrl,
            List<String> platforms,
            Long relatedItemId,
            String taglineZh,
            String taglineEn,
            String whatItDoesZh,
            String whatItDoesEn,
            List<String> highlightsZh,
            List<String> highlightsEn,
            String howToUseZh,
            String howToUseEn,
            String priceSummaryZh,
            String priceSummaryEn,
            String priceDetailZh,
            String priceDetailEn,
            String bestForZh,
            String bestForEn
    ) {}

    public record ModelCatalogResponseDto(
            String updatedAt,
            int total,
            int newCount,
            List<ModelCategoryCountDto> categories,
            List<ModelCatalogItemDto> models
    ) {}

    public record UpsertWebhookRequest(
            Long id,
            @NotBlank String name,
            @NotBlank String provider,
            @NotBlank String webhookUrl,
            Boolean enabled
    ) {}

    public record WebhookTestResponse(
            boolean ok,
            int statusCode,
            String message
    ) {}

    public record AskItemRequest(@NotBlank String question) {}

    public record AskItemResponse(
            String answer,
            String modelName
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

    public record RelatedSignalDto(
            Long id,
            Long sourceId,
            String sourceName,
            String provenance,
            String title,
            String titleZh,
            String canonicalUrl,
            OffsetDateTime publishedAt,
            Integer score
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
            String titleZh,
            String titleEn,
            String summaryZh,
            String summaryEn,
            List<String> highlightsZh,
            List<String> highlightsEn,
            String author,
            String rawSummary,
            Map<String, Object> metadata,
            String status,
            OffsetDateTime publishedAt,
            OffsetDateTime fetchedAt,
            AnalysisDto analysis,
            NoteDto note,
            String eventKey,
            int resonanceCount,
            int resonanceBoost,
            List<RelatedSignalDto> relatedSignals
    ) {
        public ItemCardDto withClustering(String eventKey,
                                          int resonanceCount,
                                          int resonanceBoost,
                                          List<RelatedSignalDto> relatedSignals,
                                          AnalysisDto updatedAnalysis,
                                          NoteDto updatedNote) {
            return new ItemCardDto(
                    id,
                    sourceId,
                    sourceName,
                    packCode,
                    canonicalUrl,
                    contentType,
                    provenance,
                    title,
                    titleZh,
                    titleEn,
                    summaryZh,
                    summaryEn,
                    highlightsZh,
                    highlightsEn,
                    author,
                    rawSummary,
                    metadata,
                    status,
                    publishedAt,
                    fetchedAt,
                    updatedAnalysis,
                    updatedNote,
                    eventKey,
                    Math.max(1, resonanceCount),
                    Math.max(0, resonanceBoost),
                    relatedSignals != null ? relatedSignals : List.of()
            );
        }
    }

    public record ItemDetailDto(
            Long id,
            Long sourceId,
            String sourceName,
            String packCode,
            String canonicalUrl,
            String contentType,
            String provenance,
            String title,
            String titleZh,
            String titleEn,
            String summaryZh,
            String summaryEn,
            List<String> highlightsZh,
            List<String> highlightsEn,
            String author,
            String rawSummary,
            String rawContent,
            Map<String, Object> metadata,
            String status,
            OffsetDateTime publishedAt,
            OffsetDateTime fetchedAt,
            AnalysisDto analysis,
            NoteDto note,
            String eventKey,
            int resonanceCount,
            int resonanceBoost,
            List<RelatedSignalDto> relatedSignals
    ) {
        public ItemDetailDto withClustering(String eventKey,
                                            int resonanceCount,
                                            int resonanceBoost,
                                            List<RelatedSignalDto> relatedSignals,
                                            AnalysisDto updatedAnalysis) {
            return new ItemDetailDto(
                    id,
                    sourceId,
                    sourceName,
                    packCode,
                    canonicalUrl,
                    contentType,
                    provenance,
                    title,
                    titleZh,
                    titleEn,
                    summaryZh,
                    summaryEn,
                    highlightsZh,
                    highlightsEn,
                    author,
                    rawSummary,
                    rawContent,
                    metadata,
                    status,
                    publishedAt,
                    fetchedAt,
                    updatedAnalysis,
                    note,
                    eventKey,
                    Math.max(1, resonanceCount),
                    Math.max(0, resonanceBoost),
                    relatedSignals != null ? relatedSignals : List.of()
            );
        }
    }

    public record AnalysisDto(
            String oneLiner,
            String titleZh,
            String titleEn,
            String summaryZh,
            String summaryEn,
            List<String> highlightsZh,
            List<String> highlightsEn,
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
                    normalizeNullableText(entity.getTitleZh()),
                    normalizeNullableText(entity.getTitleEn()),
                    normalizeNullableText(entity.getSummaryZh()),
                    normalizeNullableText(entity.getSummaryEn()),
                    entity.getHighlightsZhJson() != null ? entity.getHighlightsZhJson() : List.of(),
                    entity.getHighlightsEnJson() != null ? entity.getHighlightsEnJson() : List.of(),
                    entity.getVerdict(),
                    entity.getScore(),
                    entity.getHighlightsJson() != null ? entity.getHighlightsJson() : List.of(),
                    entity.getFitScenarios(),
                    entity.getTagsJson() != null ? entity.getTagsJson() : List.of(),
                    entity.getSecurityReportJson(),
                    entity.getModelName(),
                    entity.getAnalyzedAt()
            );
        }
    }

    private static String normalizeNullableText(String text) {
        if (text == null || text.isBlank()) {
            return null;
        }
        return text.trim();
    }

    public record NoteDto(
            boolean isBookmarked,
            boolean isRead,
            String noteMarkdown,
            OffsetDateTime updatedAt
    ) {
        public static NoteDto from(UserNoteEntity entity) {
            if (entity == null) {
                return new NoteDto(false, false, null, null);
            }
            return new NoteDto(
                    Boolean.TRUE.equals(entity.getIsBookmarked()),
                    Boolean.TRUE.equals(entity.getIsRead()),
                    entity.getNoteMarkdown(),
                    entity.getUpdatedAt()
            );
        }
    }

    public static ItemCardDto toCard(ItemEntity item, SourceEntity source, ItemAnalysisEntity analysis, UserNoteEntity note) {
        AnalysisDto analysisDto = AnalysisDto.from(analysis);
        String eventKey = EventClustering.extractEventKey(
                item.getCanonicalUrl(), item.getMetadataJson(), item.getTitle(), item.getRawSummary()
        );
        return new ItemCardDto(
                item.getId(),
                item.getSourceId(),
                source != null ? source.getName() : "Manual Ingest",
                source != null ? source.getPackCode() : String.valueOf(item.getMetadataJson().getOrDefault("pack_code", "ai_agent")),
                item.getCanonicalUrl(),
                item.getContentType(),
                item.getProvenance(),
                item.getTitle(),
                analysisDto != null ? analysisDto.titleZh() : null,
                analysisDto != null ? analysisDto.titleEn() : null,
                analysisDto != null ? analysisDto.summaryZh() : null,
                analysisDto != null ? analysisDto.summaryEn() : null,
                analysisDto != null ? analysisDto.highlightsZh() : List.of(),
                analysisDto != null ? analysisDto.highlightsEn() : List.of(),
                item.getAuthor(),
                item.getRawSummary(),
                item.getMetadataJson(),
                item.getStatus(),
                item.getPublishedAt(),
                item.getFetchedAt(),
                analysisDto,
                NoteDto.from(note),
                eventKey,
                1,
                0,
                List.of()
        );
    }

    public static ItemDetailDto toDetail(ItemEntity item, SourceEntity source, ItemAnalysisEntity analysis, UserNoteEntity note) {
        AnalysisDto analysisDto = AnalysisDto.from(analysis);
        String eventKey = EventClustering.extractEventKey(
                item.getCanonicalUrl(), item.getMetadataJson(), item.getTitle(), item.getRawSummary()
        );
        return new ItemDetailDto(
                item.getId(),
                item.getSourceId(),
                source != null ? source.getName() : "Manual Ingest",
                source != null ? source.getPackCode() : String.valueOf(item.getMetadataJson().getOrDefault("pack_code", "ai_agent")),
                item.getCanonicalUrl(),
                item.getContentType(),
                item.getProvenance(),
                item.getTitle(),
                analysisDto != null ? analysisDto.titleZh() : null,
                analysisDto != null ? analysisDto.titleEn() : null,
                analysisDto != null ? analysisDto.summaryZh() : null,
                analysisDto != null ? analysisDto.summaryEn() : null,
                analysisDto != null ? analysisDto.highlightsZh() : List.of(),
                analysisDto != null ? analysisDto.highlightsEn() : List.of(),
                item.getAuthor(),
                item.getRawSummary(),
                item.getRawContent(),
                item.getMetadataJson(),
                item.getStatus(),
                item.getPublishedAt(),
                item.getFetchedAt(),
                analysisDto,
                NoteDto.from(note),
                eventKey,
                1,
                0,
                List.of()
        );
    }
}
