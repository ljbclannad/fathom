package dev.fathom.controller;

import dev.fathom.auth.AuthContext;
import dev.fathom.dto.ApiDtos.ItemCardDto;
import dev.fathom.service.FathomQueryService;
import dev.fathom.storage.SnapshotStorage;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.http.ContentDisposition;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.nio.charset.StandardCharsets;
import java.time.LocalDate;
import java.util.List;

@RestController
@RequestMapping("/api/library")
public class LibraryController {

    private final FathomQueryService queryService;
    private final SnapshotStorage snapshotStorage;

    public LibraryController(FathomQueryService queryService, SnapshotStorage snapshotStorage) {
        this.queryService = queryService;
        this.snapshotStorage = snapshotStorage;
    }

    @GetMapping
    public List<ItemCardDto> listLibrary(
            @RequestParam(required = false) String pack,
            @RequestParam(required = false) String q,
            @RequestParam(required = false, defaultValue = "score") String sort,
            HttpServletRequest request) {
        Long userId = AuthContext.getUserId(request);
        return queryService.listFeed(pack, null, null, null, null, q, true, null, 200, userId, sort);
    }

    @GetMapping(value = "/export", produces = "text/markdown; charset=UTF-8")
    public ResponseEntity<byte[]> exportMarkdown(
            @RequestParam(required = false) String pack,
            @RequestParam(required = false) String q,
            HttpServletRequest request) {
        Long userId = AuthContext.getUserId(request);
        String markdown = queryService.buildLibraryMarkdownExport(pack, q, userId);
        String filename = "fathom-library-" + LocalDate.now() + ".md";
        if (userId != null) {
            try {
                snapshotStorage.putText("exports/user-" + userId + "-" + filename, markdown, "text/markdown; charset=utf-8");
            } catch (Exception ignored) {
            }
        }

        HttpHeaders headers = new HttpHeaders();
        headers.setContentType(new MediaType("text", "markdown", StandardCharsets.UTF_8));
        headers.setContentDisposition(ContentDisposition.attachment().filename(filename).build());
        return ResponseEntity.ok()
                .headers(headers)
                .body(markdown.getBytes(StandardCharsets.UTF_8));
    }
}
