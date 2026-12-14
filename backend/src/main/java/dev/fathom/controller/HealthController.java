package dev.fathom.controller;

import dev.fathom.config.FathomProperties;
import dev.fathom.service.PipelineOrchestrator;
import dev.fathom.storage.SnapshotStorage;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.LinkedHashMap;
import java.util.Map;

@RestController
@RequestMapping("/api/health")
public class HealthController {

    private final JdbcTemplate jdbcTemplate;
    private final FathomProperties properties;
    private final SnapshotStorage snapshotStorage;
    private final PipelineOrchestrator orchestrator;

    public HealthController(JdbcTemplate jdbcTemplate,
                            FathomProperties properties,
                            SnapshotStorage snapshotStorage,
                            PipelineOrchestrator orchestrator) {
        this.jdbcTemplate = jdbcTemplate;
        this.properties = properties;
        this.snapshotStorage = snapshotStorage;
        this.orchestrator = orchestrator;
    }

    @GetMapping
    public Map<String, Object> health() {
        boolean dbUp = false;
        String schemaVersion = null;
        try {
            Integer one = jdbcTemplate.queryForObject("SELECT 1", Integer.class);
            dbUp = Integer.valueOf(1).equals(one);
            if (dbUp) {
                try {
                    schemaVersion = jdbcTemplate.queryForObject(
                            "SELECT version FROM flyway_schema_history WHERE success = true ORDER BY installed_rank DESC LIMIT 1",
                            String.class
                    );
                } catch (Exception ignored) {
                }
            }
        } catch (Exception ignored) {
        }

        Map<String, Object> status = new LinkedHashMap<>();
        status.put("status", dbUp ? "UP" : "DEGRADED");
        status.put("database", dbUp ? "connected" : "unreachable");
        status.put("schemaVersion", schemaVersion);
        status.put("llmMode", properties.getLlm().isConfigured() ? properties.getLlm().getModel() : "heuristic-fallback");
        status.put("storageBackend", snapshotStorage.backendName());
        status.put("pipelineRunning", orchestrator.isRunning());
        status.put("virtualThread", Thread.currentThread().isVirtual());
        return status;
    }
}
