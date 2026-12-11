package dev.fathom.controller;

import dev.fathom.dto.ApiDtos.DailyDigestDto;
import dev.fathom.dto.ApiDtos.GenerateDigestRequest;
import dev.fathom.service.DigestService;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.util.List;

@RestController
@RequestMapping("/api/digests")
public class DigestController {

    private final DigestService digestService;

    public DigestController(DigestService digestService) {
        this.digestService = digestService;
    }

    @GetMapping
    public List<DailyDigestDto> listDigests(@RequestParam(defaultValue = "30") int limit) {
        return digestService.listDigests(limit);
    }

    @PostMapping("/generate")
    public ResponseEntity<DailyDigestDto> generateDigest(@RequestBody(required = false) GenerateDigestRequest request) {
        Integer hours = request != null ? request.hours() : null;
        Boolean push = request != null ? request.push() : null;
        DailyDigestDto created = digestService.generateDigest(hours, push);
        return ResponseEntity.status(HttpStatus.CREATED).body(created);
    }
}
