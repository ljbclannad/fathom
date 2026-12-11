package dev.fathom.storage;

import java.util.Optional;

/**
 * Abstraction for storing raw snapshots, SKILL.md captures, and Markdown library exports.
 * Default implementation stores locally; optional Cloudflare R2 implementation can be enabled via FATHOM_R2_ENABLED=true.
 */
public interface SnapshotStorage {

    String backendName();

    String putText(String key, String content, String contentType);

    Optional<String> getText(String key);
}
