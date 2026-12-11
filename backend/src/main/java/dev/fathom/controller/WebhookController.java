package dev.fathom.controller;

import dev.fathom.dto.ApiDtos.UpsertWebhookRequest;
import dev.fathom.dto.ApiDtos.WebhookTestResponse;
import dev.fathom.entity.WebhookEntity;
import dev.fathom.service.WebhookService;
import jakarta.validation.Valid;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.util.List;

@RestController
@RequestMapping("/api/webhooks")
public class WebhookController {

    private final WebhookService webhookService;

    public WebhookController(WebhookService webhookService) {
        this.webhookService = webhookService;
    }

    @GetMapping
    public List<WebhookEntity> listWebhooks() {
        return webhookService.listWebhooks();
    }

    @PostMapping
    public ResponseEntity<WebhookEntity> upsertWebhook(@Valid @RequestBody UpsertWebhookRequest request) {
        boolean isCreate = request.id() == null;
        WebhookEntity saved = webhookService.upsertWebhook(request);
        return ResponseEntity.status(isCreate ? HttpStatus.CREATED : HttpStatus.OK).body(saved);
    }

    @DeleteMapping("/{id}")
    public ResponseEntity<Void> deleteWebhook(@PathVariable Long id) {
        return webhookService.deleteWebhook(id)
                ? ResponseEntity.noContent().build()
                : ResponseEntity.notFound().build();
    }

    @PostMapping("/{id}/test")
    public ResponseEntity<WebhookTestResponse> testWebhook(@PathVariable Long id) {
        return webhookService.testWebhook(id)
                .map(ResponseEntity::ok)
                .orElseGet(() -> ResponseEntity.notFound().build());
    }
}
