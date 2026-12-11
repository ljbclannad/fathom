package dev.fathom.service.collector;

import java.time.OffsetDateTime;
import java.util.LinkedHashMap;
import java.util.Map;

public record CollectedSignal(
        String canonicalUrl,
        String contentType,
        String provenance,
        String title,
        String author,
        String rawSummary,
        String rawContent,
        Map<String, Object> metadata,
        OffsetDateTime publishedAt
) {
    public CollectedSignal {
        metadata = metadata != null ? new LinkedHashMap<>(metadata) : new LinkedHashMap<>();
    }
}
