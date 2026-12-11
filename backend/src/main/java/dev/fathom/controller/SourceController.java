package dev.fathom.controller;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.baomidou.mybatisplus.core.conditions.update.LambdaUpdateWrapper;
import dev.fathom.dto.ApiDtos.*;
import dev.fathom.entity.SourceEntity;
import dev.fathom.mapper.SourceMapper;
import dev.fathom.service.FathomQueryService;
import dev.fathom.service.OpmlService;
import dev.fathom.service.PipelineOrchestrator;
import dev.fathom.service.RssProbeService;
import jakarta.validation.Valid;
import org.springframework.http.ContentDisposition;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.nio.charset.StandardCharsets;
import java.time.OffsetDateTime;
import java.util.LinkedHashMap;
import java.util.List;

@RestController
@RequestMapping("/api")
public class SourceController {

    private final SourceMapper sourceMapper;
    private final FathomQueryService queryService;
    private final PipelineOrchestrator orchestrator;
    private final RssProbeService rssProbeService;
    private final OpmlService opmlService;

    public SourceController(SourceMapper sourceMapper,
                            FathomQueryService queryService,
                            PipelineOrchestrator orchestrator,
                            RssProbeService rssProbeService,
                            OpmlService opmlService) {
        this.sourceMapper = sourceMapper;
        this.queryService = queryService;
        this.orchestrator = orchestrator;
        this.rssProbeService = rssProbeService;
        this.opmlService = opmlService;
    }

    @GetMapping("/packs")
    public List<PackSummary> listPacks() {
        return queryService.listPacks();
    }

    @PatchMapping("/packs/{packCode}")
    public List<PackSummary> togglePack(@PathVariable String packCode, @RequestBody TogglePackRequest request) {
        sourceMapper.update(null, new LambdaUpdateWrapper<SourceEntity>()
                .eq(SourceEntity::getPackCode, packCode)
                .set(SourceEntity::getEnabled, request.enabled())
                .set(SourceEntity::getUpdatedAt, OffsetDateTime.now()));
        return queryService.listPacks();
    }

    @GetMapping("/sources")
    public List<SourceEntity> listSources(@RequestParam(required = false) String pack) {
        LambdaQueryWrapper<SourceEntity> wrapper = new LambdaQueryWrapper<SourceEntity>()
                .orderByAsc(SourceEntity::getPackCode)
                .orderByAsc(SourceEntity::getId);
        if (pack != null && !pack.isBlank() && !"all".equalsIgnoreCase(pack)) {
            wrapper.eq(SourceEntity::getPackCode, pack);
        }
        return sourceMapper.selectList(wrapper);
    }

    @PostMapping("/sources")
    public ResponseEntity<SourceEntity> createSource(@Valid @RequestBody CreateSourceRequest req) {
        SourceEntity entity = new SourceEntity();
        entity.setPackCode(req.packCode().trim());
        entity.setSourceType(req.sourceType().trim());
        entity.setName(req.name().trim());
        entity.setEndpoint(req.endpoint().trim());
        entity.setConfigJson(req.configJson() != null ? new LinkedHashMap<>(req.configJson()) : new LinkedHashMap<>());
        entity.setFetchIntervalMin(req.fetchIntervalMin() != null && req.fetchIntervalMin() > 0 ? req.fetchIntervalMin() : 60);
        entity.setEnabled(req.enabled() == null || req.enabled());
        entity.setCreatedAt(OffsetDateTime.now());
        entity.setUpdatedAt(OffsetDateTime.now());
        sourceMapper.insert(entity);
        return ResponseEntity.status(HttpStatus.CREATED).body(entity);
    }

    @RequestMapping(value = "/sources/{id}", method = {RequestMethod.PATCH, RequestMethod.PUT})
    public ResponseEntity<SourceEntity> updateSource(@PathVariable Long id, @RequestBody UpdateSourceRequest req) {
        SourceEntity existing = sourceMapper.selectById(id);
        if (existing == null) {
            return ResponseEntity.notFound().build();
        }
        if (req.name() != null && !req.name().isBlank()) existing.setName(req.name().trim());
        if (req.endpoint() != null && !req.endpoint().isBlank()) existing.setEndpoint(req.endpoint().trim());
        if (req.configJson() != null) existing.setConfigJson(new LinkedHashMap<>(req.configJson()));
        if (req.fetchIntervalMin() != null && req.fetchIntervalMin() > 0) existing.setFetchIntervalMin(req.fetchIntervalMin());
        if (req.enabled() != null) existing.setEnabled(req.enabled());
        existing.setUpdatedAt(OffsetDateTime.now());
        sourceMapper.updateById(existing);
        return ResponseEntity.ok(existing);
    }

    @DeleteMapping("/sources/{id}")
    public ResponseEntity<Void> deleteSource(@PathVariable Long id) {
        int deleted = sourceMapper.deleteById(id);
        return deleted > 0 ? ResponseEntity.noContent().build() : ResponseEntity.notFound().build();
    }

    @PostMapping("/sources/fetch-now")
    public FetchRunSummary fetchNow() {
        return orchestrator.fetchAllEnabledSources();
    }

    @PostMapping("/sources/cleanup")
    public CleanupItemsResponse cleanupOldNoise(@RequestBody(required = false) CleanupItemsRequest request) {
        Integer olderThanDays = request != null ? request.olderThanDays() : null;
        return orchestrator.cleanupOldSkipNoise(olderThanDays);
    }

    @PostMapping("/sources/{id}/fetch")
    public FetchRunSummary fetchSource(@PathVariable Long id) {
        return orchestrator.fetchSingleSource(id);
    }

    @PostMapping("/sources/probe")
    public ProbeSourceResponse probeSource(@Valid @RequestBody ProbeSourceRequest request) {
        return rssProbeService.probe(request.url());
    }

    @GetMapping(value = "/sources/opml/export", produces = "application/xml; charset=UTF-8")
    public ResponseEntity<byte[]> exportOpml(@RequestParam(defaultValue = "false") boolean enabledOnly) {
        String xml = opmlService.exportOpml(enabledOnly);
        HttpHeaders headers = new HttpHeaders();
        headers.setContentType(new MediaType("application", "xml", StandardCharsets.UTF_8));
        headers.setContentDisposition(ContentDisposition.attachment().filename("fathom-feeds.opml").build());
        return ResponseEntity.ok()
                .headers(headers)
                .body(xml.getBytes(StandardCharsets.UTF_8));
    }

    @PostMapping("/sources/opml/import")
    public OpmlImportResponse importOpml(@Valid @RequestBody OpmlImportRequest request) {
        return opmlService.importOpml(request.opmlXml(), request.defaultPackCode());
    }
}
