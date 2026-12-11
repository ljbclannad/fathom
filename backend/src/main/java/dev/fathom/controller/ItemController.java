package dev.fathom.controller;

import dev.fathom.dto.ApiDtos.*;
import dev.fathom.entity.ItemEntity;
import dev.fathom.service.FathomQueryService;
import dev.fathom.service.PipelineOrchestrator;
import jakarta.validation.Valid;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.util.List;

@RestController
@RequestMapping("/api/items")
public class ItemController {

    private final FathomQueryService queryService;
    private final PipelineOrchestrator orchestrator;

    public ItemController(FathomQueryService queryService, PipelineOrchestrator orchestrator) {
        this.queryService = queryService;
        this.orchestrator = orchestrator;
    }

    @GetMapping
    public List<ItemCardDto> listItems(
            @RequestParam(required = false) String pack,
            @RequestParam(required = false) String contentType,
            @RequestParam(required = false) String verdict,
            @RequestParam(required = false) String riskLevel,
            @RequestParam(required = false) String q,
            @RequestParam(required = false) Boolean bookmarked,
            @RequestParam(required = false) Boolean unread,
            @RequestParam(defaultValue = "100") int limit) {
        return queryService.listFeed(pack, contentType, verdict, riskLevel, q, bookmarked, unread, limit);
    }

    @GetMapping("/{id}")
    public ResponseEntity<ItemDetailDto> getItem(@PathVariable Long id) {
        return queryService.getItemDetail(id)
                .map(ResponseEntity::ok)
                .orElseGet(() -> ResponseEntity.notFound().build());
    }

    @PostMapping("/ingest")
    public ResponseEntity<ItemDetailDto> ingestUrl(@Valid @RequestBody IngestUrlRequest request) {
        ItemEntity saved = orchestrator.ingestManualUrl(request.url(), request.packCode(), request.contentType());
        return queryService.getItemDetail(saved.getId())
                .map(dto -> ResponseEntity.status(HttpStatus.CREATED).body(dto))
                .orElseGet(() -> ResponseEntity.status(HttpStatus.INTERNAL_SERVER_ERROR).build());
    }

    @PostMapping("/{id}/reanalyze")
    public ResponseEntity<ItemDetailDto> reanalyze(@PathVariable Long id) {
        orchestrator.reanalyzeItem(id);
        return queryService.getItemDetail(id)
                .map(ResponseEntity::ok)
                .orElseGet(() -> ResponseEntity.notFound().build());
    }

    @PutMapping("/{id}/note")
    public NoteDto updateNote(@PathVariable Long id, @RequestBody UpdateNoteRequest request) {
        return queryService.upsertNote(id, request);
    }
}
