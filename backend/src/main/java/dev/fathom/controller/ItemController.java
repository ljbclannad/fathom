package dev.fathom.controller;

import dev.fathom.auth.AuthContext;
import dev.fathom.auth.AuthenticatedUser;
import dev.fathom.dto.ApiDtos.*;
import dev.fathom.entity.ItemEntity;
import dev.fathom.service.FathomQueryService;
import dev.fathom.service.ItemQaService;
import dev.fathom.service.PipelineOrchestrator;
import jakarta.servlet.http.HttpServletRequest;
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
    private final ItemQaService itemQaService;

    public ItemController(FathomQueryService queryService,
                          PipelineOrchestrator orchestrator,
                          ItemQaService itemQaService) {
        this.queryService = queryService;
        this.orchestrator = orchestrator;
        this.itemQaService = itemQaService;
    }

    @GetMapping
    public List<ItemCardDto> listItems(
            @RequestParam(required = false) String pack,
            @RequestParam(required = false) Long sourceId,
            @RequestParam(required = false) String contentType,
            @RequestParam(required = false) String verdict,
            @RequestParam(required = false) String riskLevel,
            @RequestParam(required = false) String tag,
            @RequestParam(required = false) String q,
            @RequestParam(required = false) Boolean bookmarked,
            @RequestParam(required = false) Boolean bookmarkedOnly,
            @RequestParam(required = false) Boolean unread,
            @RequestParam(required = false) Boolean unreadOnly,
            @RequestParam(required = false) String days,
            @RequestParam(required = false) Boolean excludeSkip,
            @RequestParam(required = false, defaultValue = "score") String sort,
            @RequestParam(required = false) Integer limit,
            @RequestParam(required = false) Integer offset,
            @RequestParam(required = false) Boolean cluster,
            HttpServletRequest request) {
        Boolean effectiveBookmarkedOnly = Boolean.TRUE.equals(bookmarkedOnly) || Boolean.TRUE.equals(bookmarked) ? Boolean.TRUE : null;
        Boolean effectiveUnreadOnly = Boolean.TRUE.equals(unreadOnly) || Boolean.TRUE.equals(unread) ? Boolean.TRUE : null;
        Integer effectiveDays = parsePositiveInt(days);
        Boolean effectiveExcludeSkip = Boolean.TRUE.equals(excludeSkip) ? Boolean.TRUE : null;
        int effectiveLimit = FathomQueryService.normalizeFeedLimit(limit);
        int effectiveOffset = FathomQueryService.normalizeFeedOffset(offset);
        boolean effectiveCluster = cluster == null || Boolean.TRUE.equals(cluster);
        Long userId = AuthContext.getUserId(request);
        return queryService.listFeed(
                pack, sourceId, contentType, verdict, riskLevel, q,
                effectiveBookmarkedOnly, effectiveUnreadOnly, effectiveLimit, userId, sort,
                effectiveDays, effectiveExcludeSkip, tag, effectiveOffset, effectiveCluster
        );
    }

    static Integer parsePositiveInt(String raw) {
        if (raw == null || raw.isBlank()) {
            return null;
        }
        String trimmed = raw.trim();
        if (!trimmed.matches("\\d+")) {
            return null;
        }
        try {
            int parsed = Integer.parseInt(trimmed);
            return parsed > 0 ? parsed : null;
        } catch (NumberFormatException e) {
            return null;
        }
    }

    @PostMapping("/mark-read")
    public MarkReadResponse markRead(@RequestBody(required = false) MarkReadRequest request,
                                     HttpServletRequest httpRequest) {
        AuthenticatedUser user = AuthContext.requireUser(httpRequest);
        return queryService.markItemsRead(request, user.id());
    }

    @GetMapping("/{id}")
    public ResponseEntity<ItemDetailDto> getItem(@PathVariable Long id, HttpServletRequest request) {
        Long userId = AuthContext.getUserId(request);
        return queryService.getItemDetail(id, userId)
                .map(ResponseEntity::ok)
                .orElseGet(() -> ResponseEntity.notFound().build());
    }

    @PostMapping("/ingest")
    public ResponseEntity<ItemDetailDto> ingestUrl(@Valid @RequestBody IngestUrlRequest request,
                                                   HttpServletRequest httpRequest) {
        ItemEntity saved = orchestrator.ingestManualUrl(request.url(), request.packCode(), request.contentType());
        Long userId = AuthContext.getUserId(httpRequest);
        return queryService.getItemDetail(saved.getId(), userId)
                .map(dto -> ResponseEntity.status(HttpStatus.CREATED).body(dto))
                .orElseGet(() -> ResponseEntity.status(HttpStatus.INTERNAL_SERVER_ERROR).build());
    }

    @PostMapping("/reanalyze-batch")
    public ReanalyzeBatchResponse reanalyzeBatch(@RequestBody(required = false) ReanalyzeBatchRequest request) {
        Integer limit = request != null ? request.limit() : null;
        Integer minScore = request != null ? request.minScore() : null;
        Boolean onlyNonChinese = request != null ? request.onlyNonChinese() : null;
        Boolean onlyMissingBilingual = request != null ? request.onlyMissingBilingual() : null;
        return orchestrator.reanalyzeBatch(limit, minScore, onlyNonChinese, onlyMissingBilingual);
    }

    @PostMapping("/{id}/reanalyze")
    public ResponseEntity<ItemDetailDto> reanalyze(@PathVariable Long id, HttpServletRequest httpRequest) {
        orchestrator.reanalyzeItem(id);
        Long userId = AuthContext.getUserId(httpRequest);
        return queryService.getItemDetail(id, userId)
                .map(ResponseEntity::ok)
                .orElseGet(() -> ResponseEntity.notFound().build());
    }

    @RequestMapping(value = "/{id}/note", method = {RequestMethod.PUT, RequestMethod.POST})
    public NoteDto updateNote(@PathVariable Long id,
                              @RequestBody UpdateNoteRequest request,
                              HttpServletRequest httpRequest) {
        AuthenticatedUser user = AuthContext.requireUser(httpRequest);
        return queryService.upsertNote(id, request, user.id());
    }

    @PostMapping("/{id}/ask")
    public ResponseEntity<AskItemResponse> askItem(@PathVariable Long id, @Valid @RequestBody AskItemRequest request) {
        return itemQaService.askItem(id, request.question())
                .map(ResponseEntity::ok)
                .orElseGet(() -> ResponseEntity.notFound().build());
    }
}
