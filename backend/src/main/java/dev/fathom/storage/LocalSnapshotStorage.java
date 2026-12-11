package dev.fathom.storage;

import dev.fathom.config.FathomProperties;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.stereotype.Service;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Optional;

@Service
@ConditionalOnProperty(name = "fathom.r2.enabled", havingValue = "false", matchIfMissing = true)
public class LocalSnapshotStorage implements SnapshotStorage {

    private static final Logger log = LoggerFactory.getLogger(LocalSnapshotStorage.class);
    private final Path baseDir;

    public LocalSnapshotStorage(FathomProperties properties) {
        this.baseDir = Path.of(properties.getStorage().getLocalDir()).toAbsolutePath().normalize();
    }

    @Override
    public String backendName() {
        return "local";
    }

    @Override
    public String putText(String key, String content, String contentType) {
        Path target = resolveSafe(key);
        try {
            Files.createDirectories(target.getParent());
            Files.writeString(target, content == null ? "" : content, StandardCharsets.UTF_8);
            return "local://" + sanitizeKey(key);
        } catch (IOException e) {
            log.warn("Failed to store local snapshot {}: {}", key, e.getMessage());
            throw new IllegalStateException("Failed to write local snapshot", e);
        }
    }

    @Override
    public Optional<String> getText(String key) {
        Path target = resolveSafe(key);
        if (!Files.exists(target)) {
            return Optional.empty();
        }
        try {
            return Optional.of(Files.readString(target, StandardCharsets.UTF_8));
        } catch (IOException e) {
            log.warn("Failed to read local snapshot {}: {}", key, e.getMessage());
            return Optional.empty();
        }
    }

    private Path resolveSafe(String key) {
        String clean = sanitizeKey(key);
        Path resolved = baseDir.resolve(clean).normalize();
        if (!resolved.startsWith(baseDir)) {
            throw new IllegalArgumentException("Invalid storage key: " + key);
        }
        return resolved;
    }

    private String sanitizeKey(String key) {
        return key.replace("\\", "/").replaceAll("^/+", "");
    }
}
