package dev.fathom.controller;

import dev.fathom.auth.AuthContext;
import dev.fathom.dto.ApiDtos.ModelCatalogResponseDto;
import dev.fathom.service.ModelCatalogService;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.http.HttpHeaders;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/models")
public class ModelController {

    private static final String PUBLIC_CACHE_CONTROL =
            "public, max-age=300, s-maxage=600, stale-while-revalidate=1200";

    private final ModelCatalogService modelCatalogService;

    public ModelController(ModelCatalogService modelCatalogService) {
        this.modelCatalogService = modelCatalogService;
    }

    @GetMapping
    public ResponseEntity<ModelCatalogResponseDto> listModels(
            @RequestParam(required = false) String category,
            @RequestParam(required = false) String access,
            @RequestParam(required = false) String freeOnly,
            @RequestParam(required = false) String newOnly,
            @RequestParam(required = false) String q,
            HttpServletRequest request
    ) {
        ModelCatalogResponseDto catalog = modelCatalogService.queryCatalog(
                category,
                access,
                freeOnly,
                newOnly,
                q
        );

        Long userId = AuthContext.getUserId(request);
        String cacheControl = userId == null ? PUBLIC_CACHE_CONTROL : "private, no-store";

        return ResponseEntity.ok()
                .header(HttpHeaders.CACHE_CONTROL, cacheControl)
                .body(catalog);
    }
}
