package dev.fathom.controller;

import dev.fathom.auth.AuthContext;
import dev.fathom.dto.ApiDtos.StatsSummaryDto;
import dev.fathom.service.FathomQueryService;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/stats")
public class StatsController {

    private final FathomQueryService queryService;

    public StatsController(FathomQueryService queryService) {
        this.queryService = queryService;
    }

    @GetMapping("/summary")
    public StatsSummaryDto getSummary(HttpServletRequest request) {
        Long userId = AuthContext.getUserId(request);
        return queryService.getStatsSummary(userId);
    }
}
