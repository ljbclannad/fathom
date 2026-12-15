package dev.fathom.controller;

import dev.fathom.auth.AuthContext;
import dev.fathom.dto.ApiDtos.DailyDigestDto;
import dev.fathom.dto.ApiDtos.GenerateDigestRequest;
import dev.fathom.dto.ApiDtos.WeeklyTopDto;
import dev.fathom.service.DigestService;
import dev.fathom.service.FathomQueryService;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.util.List;

@RestController
@RequestMapping("/api/digests")
public class DigestController {

    private final DigestService digestService;
    private final FathomQueryService queryService;

    public DigestController(DigestService digestService, FathomQueryService queryService) {
        this.digestService = digestService;
        this.queryService = queryService;
    }

    @GetMapping("/weekly")
    public ResponseEntity<WeeklyTopDto> getWeeklyTop(
            @RequestParam(required = false) String days,
            @RequestParam(required = false) String limit,
            @RequestParam(required = false) String pack,
            HttpServletRequest request) {
        int effectiveDays = FathomQueryService.normalizeWeeklyDays(days);
        int effectiveLimit = FathomQueryService.normalizeWeeklyLimit(limit);
        Long userId = AuthContext.getUserId(request);
        WeeklyTopDto weekly = queryService.getWeeklyTop(effectiveDays, effectiveLimit, pack, userId);

        String cacheControl = userId == null ? "public, max-age=300" : "private, no-store";
        return ResponseEntity.ok()
                .header(HttpHeaders.CACHE_CONTROL, cacheControl)
                .body(weekly);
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
