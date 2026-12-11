package dev.fathom.controller;

import dev.fathom.dto.ApiDtos.ItemCardDto;
import dev.fathom.service.FathomQueryService;
import dev.fathom.storage.SnapshotStorage;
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
            @RequestParam(required = false) String q) {
        return queryService.listFeed(pack, null, null, null, q, true, null, 200);
    }

    @GetMapping(value = "/export", produces = "text/markdown; charset=UTF-8")
    public ResponseEntity<byte[]> exportMarkdown(
            @RequestParam(required = false) String pack,
            @RequestParam(required = false) String q) {
        String markdown = queryService.buildLibraryMarkdownExport(pack, q);
        String filename = "fathom-library-" + LocalDate.now() + ".md";
        try {
            snapshotStorage.putText("exports/" + filename, markdown, "text/markdown; charset=utf-8");
        } catch (Exception ignored) {
        }

        HttpHeaders headers = new HttpHeaders();
        headers.setContentType(new MediaType("text", "markdown", StandardCharsets.UTF_8));
        headers.setContentDisposition(ContentDisposition.attachment().filename(filename).build());
        return ResponseEntity.ok()
                .headers(headers)
                .body(markdown.getBytes(StandardCharsets.UTF_8));
    }
}
