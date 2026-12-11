package dev.fathom.service;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.fasterxml.jackson.databind.ObjectMapper;
import dev.fathom.dto.ApiDtos.UpsertWebhookRequest;
import dev.fathom.dto.ApiDtos.WebhookTestResponse;
import dev.fathom.entity.DailyDigestEntity;
import dev.fathom.entity.WebhookEntity;
import dev.fathom.mapper.WebhookMapper;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.util.*;

/**
 * Manages webhook subscriptions and delivers formatted payloads to Feishu, Slack, Discord, and generic webhooks.
 */
@Service
public class WebhookService {

    private static final Logger log = LoggerFactory.getLogger(WebhookService.class);

    public static final Set<String> SUPPORTED_PROVIDERS = Set.of("feishu", "generic", "slack", "discord");

    private static final Duration CONNECT_TIMEOUT = Duration.ofSeconds(10);
    private static final Duration REQUEST_TIMEOUT = Duration.ofSeconds(12);

    @FunctionalInterface
    public interface WebhookHttpPoster {
        HttpPostResult postJson(URI uri, String jsonBody);
    }

    public record HttpPostResult(boolean ok, int statusCode, String message) {}

    private final WebhookMapper webhookMapper;
    private final ObjectMapper objectMapper;
    private final WebhookHttpPoster httpPoster;

    @Autowired
    public WebhookService(WebhookMapper webhookMapper, ObjectMapper objectMapper) {
        this.webhookMapper = webhookMapper;
        this.objectMapper = objectMapper;
        HttpClient client = HttpClient.newBuilder()
                .connectTimeout(CONNECT_TIMEOUT)
                .followRedirects(HttpClient.Redirect.NORMAL)
                .build();
        this.httpPoster = (uri, jsonBody) -> postWithHttpClient(client, uri, jsonBody);
    }

    WebhookService(WebhookMapper webhookMapper, ObjectMapper objectMapper, WebhookHttpPoster httpPoster) {
        this.webhookMapper = webhookMapper;
        this.objectMapper = objectMapper;
        this.httpPoster = httpPoster;
    }

    public List<WebhookEntity> listWebhooks() {
        return webhookMapper.selectList(
                new LambdaQueryWrapper<WebhookEntity>().orderByAsc(WebhookEntity::getId)
        );
    }

    public WebhookEntity upsertWebhook(UpsertWebhookRequest req) {
        String provider = normalizeProvider(req.provider());
        URI validatedUri = validateWebhookUrl(req.webhookUrl());
        String name = req.name().trim();
        boolean enabled = req.enabled() == null || req.enabled();
        OffsetDateTime now = OffsetDateTime.now();

        if (req.id() != null) {
            WebhookEntity existing = webhookMapper.selectById(req.id());
            if (existing == null) {
                throw new IllegalArgumentException("Webhook not found: " + req.id());
            }
            existing.setName(name);
            existing.setProvider(provider);
            existing.setWebhookUrl(validatedUri.toString());
            existing.setEnabled(enabled);
            existing.setUpdatedAt(now);
            webhookMapper.updateById(existing);
            return existing;
        }

        WebhookEntity created = new WebhookEntity();
        created.setName(name);
        created.setProvider(provider);
        created.setWebhookUrl(validatedUri.toString());
        created.setEnabled(enabled);
        created.setCreatedAt(now);
        created.setUpdatedAt(now);
        webhookMapper.insert(created);
        return created;
    }

    public boolean deleteWebhook(Long id) {
        return webhookMapper.deleteById(id) > 0;
    }

    public Optional<WebhookTestResponse> testWebhook(Long id) {
        WebhookEntity webhook = webhookMapper.selectById(id);
        if (webhook == null) {
            return Optional.empty();
        }
        DailyDigestEntity testDigest = new DailyDigestEntity();
        testDigest.setDigestDate(LocalDate.now());
        testDigest.setTitle("Fathom Webhook Test — " + webhook.getName());
        testDigest.setItemCount(1);
        testDigest.setMustReadCount(1);
        testDigest.setSummaryMarkdown(
                "This is a test notification from **Fathom** to verify your `"
                        + webhook.getProvider() + "` webhook integration is reachable and properly formatted."
        );
        testDigest.setTopItemsJson(List.of(Map.of(
                "title", "Fathom Connectivity Check",
                "url", "https://github.com/fathom-radar/fathom",
                "verdict", "must_read",
                "score", 95
        )));
        return Optional.of(deliverToWebhook(webhook, testDigest, true));
    }

    public int pushDigestToEnabledWebhooks(DailyDigestEntity digest) {
        List<WebhookEntity> enabled = webhookMapper.selectList(
                new LambdaQueryWrapper<WebhookEntity>()
                        .eq(WebhookEntity::getEnabled, true)
                        .orderByAsc(WebhookEntity::getId)
        );
        int succeeded = 0;
        for (WebhookEntity webhook : enabled) {
            WebhookTestResponse res = deliverToWebhook(webhook, digest, false);
            if (res.ok()) {
                succeeded++;
            }
        }
        return succeeded;
    }

    public WebhookTestResponse deliverToWebhook(WebhookEntity webhook, DailyDigestEntity digest, boolean isTest) {
        OffsetDateTime now = OffsetDateTime.now();
        try {
            URI uri = validateWebhookUrl(webhook.getWebhookUrl());
            Map<String, Object> payload = buildPayload(webhook.getProvider(), digest, isTest);
            String jsonBody = objectMapper.writeValueAsString(payload);

            HttpPostResult result = httpPoster.postJson(uri, jsonBody);

            webhook.setLastPushedAt(now);
            webhook.setLastStatus(result.ok() ? "ok" : "error");
            webhook.setLastError(result.ok() ? null : truncate(result.message(), 500));
            webhook.setUpdatedAt(now);
            webhookMapper.updateById(webhook);

            return new WebhookTestResponse(result.ok(), result.statusCode(), result.message());
        } catch (Exception e) {
            String err = e.getMessage() != null ? e.getMessage() : e.getClass().getSimpleName();
            log.warn("Webhook delivery failed for {} ({}): {}", webhook.getName(), webhook.getProvider(), err);
            webhook.setLastPushedAt(now);
            webhook.setLastStatus("error");
            webhook.setLastError(truncate(err, 500));
            webhook.setUpdatedAt(now);
            webhookMapper.updateById(webhook);
            return new WebhookTestResponse(false, 0, err);
        }
    }

    public Map<String, Object> buildPayload(String providerRaw, DailyDigestEntity digest, boolean isTest) {
        String provider = normalizeProvider(providerRaw);
        String textBody = buildPlainTextDigest(digest);

        return switch (provider) {
            case "feishu" -> {
                Map<String, Object> content = new LinkedHashMap<>();
                content.put("text", truncate(textBody, 4000));
                Map<String, Object> body = new LinkedHashMap<>();
                body.put("msg_type", "text");
                body.put("content", content);
                yield body;
            }
            case "slack" -> {
                Map<String, Object> body = new LinkedHashMap<>();
                body.put("text", truncate(textBody, 3800));
                yield body;
            }
            case "discord" -> {
                Map<String, Object> body = new LinkedHashMap<>();
                body.put("content", truncate(textBody, 1950));
                yield body;
            }
            default -> {
                Map<String, Object> body = new LinkedHashMap<>();
                body.put("event", isTest ? "fathom.webhook.test" : "fathom.digest");
                body.put("title", digest.getTitle() != null ? digest.getTitle() : "Fathom Daily Digest");
                body.put("digestDate", digest.getDigestDate() != null ? digest.getDigestDate().toString() : LocalDate.now().toString());
                body.put("itemCount", digest.getItemCount() != null ? digest.getItemCount() : 0);
                body.put("mustReadCount", digest.getMustReadCount() != null ? digest.getMustReadCount() : 0);
                body.put("summaryMarkdown", digest.getSummaryMarkdown() != null ? digest.getSummaryMarkdown() : "");
                body.put("topItems", digest.getTopItemsJson() != null ? digest.getTopItemsJson() : List.of());
                body.put("sentAt", OffsetDateTime.now().toString());
                yield body;
            }
        };
    }

    private String buildPlainTextDigest(DailyDigestEntity digest) {
        StringBuilder sb = new StringBuilder();
        String title = digest.getTitle() != null ? digest.getTitle() : "Fathom Daily Digest";
        sb.append(title).append("\n");
        if (digest.getDigestDate() != null) {
            sb.append("Date: ").append(digest.getDigestDate())
                    .append(" | Signals: ").append(digest.getItemCount() != null ? digest.getItemCount() : 0)
                    .append(" | Must-Read: ").append(digest.getMustReadCount() != null ? digest.getMustReadCount() : 0)
                    .append("\n\n");
        }
        if (digest.getSummaryMarkdown() != null && !digest.getSummaryMarkdown().isBlank()) {
            sb.append(digest.getSummaryMarkdown().trim());
        }
        return sb.toString();
    }

    private HttpPostResult postWithHttpClient(HttpClient client, URI uri, String jsonBody) {
        try {
            HttpRequest request = HttpRequest.newBuilder(uri)
                    .timeout(REQUEST_TIMEOUT)
                    .header("Content-Type", "application/json; charset=UTF-8")
                    .header("User-Agent", "FathomRadar/0.2 (+https://github.com/fathom-radar/fathom)")
                    .POST(HttpRequest.BodyPublishers.ofString(jsonBody, StandardCharsets.UTF_8))
                    .build();
            HttpResponse<String> response = client.send(request, HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8));
            int code = response.statusCode();
            boolean ok = code >= 200 && code < 300;
            String bodySnippet = response.body() != null ? truncate(response.body().trim(), 200) : "";
            String msg = ok
                    ? (bodySnippet.isBlank() ? "Delivered successfully (HTTP " + code + ")" : "HTTP " + code + ": " + bodySnippet)
                    : "Webhook returned HTTP " + code + (bodySnippet.isBlank() ? "" : ": " + bodySnippet);
            return new HttpPostResult(ok, code, msg);
        } catch (Exception e) {
            return new HttpPostResult(false, 0, e.getMessage() != null ? e.getMessage() : e.getClass().getSimpleName());
        }
    }

    public String normalizeProvider(String provider) {
        if (provider == null || provider.isBlank()) {
            throw new IllegalArgumentException("Webhook provider is required");
        }
        String normalized = provider.trim().toLowerCase(Locale.ROOT);
        if (!SUPPORTED_PROVIDERS.contains(normalized)) {
            throw new IllegalArgumentException("Unsupported webhook provider: " + provider
                    + ". Allowed values: feishu, generic, slack, discord");
        }
        return normalized;
    }

    public URI validateWebhookUrl(String rawUrl) {
        if (rawUrl == null || rawUrl.isBlank()) {
            throw new IllegalArgumentException("Webhook URL must not be blank");
        }
        URI uri;
        try {
            uri = URI.create(rawUrl.trim());
        } catch (Exception e) {
            throw new IllegalArgumentException("Invalid webhook URL: " + rawUrl);
        }
        String scheme = uri.getScheme();
        if (scheme == null || (!"http".equalsIgnoreCase(scheme) && !"https".equalsIgnoreCase(scheme))) {
            throw new IllegalArgumentException("Webhook URL must use http or https scheme");
        }
        if (uri.getHost() == null || uri.getHost().isBlank()) {
            throw new IllegalArgumentException("Webhook URL must include a valid host");
        }
        return uri;
    }

    private String truncate(String s, int max) {
        if (s == null) return "";
        return s.length() <= max ? s : s.substring(0, max - 1) + "…";
    }
}
