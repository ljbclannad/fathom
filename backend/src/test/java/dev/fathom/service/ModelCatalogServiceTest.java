package dev.fathom.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import dev.fathom.auth.AuthContext;
import dev.fathom.auth.AuthenticatedUser;
import dev.fathom.controller.ModelController;
import dev.fathom.dto.ApiDtos.ModelCatalogItemDto;
import dev.fathom.dto.ApiDtos.ModelCatalogResponseDto;
import dev.fathom.dto.ApiDtos.ModelCategoryCountDto;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpHeaders;
import org.springframework.http.ResponseEntity;
import org.springframework.mock.web.MockHttpServletRequest;

import java.util.List;
import java.util.Set;
import java.util.regex.Pattern;
import java.util.stream.Collectors;

import static org.assertj.core.api.Assertions.assertThat;

class ModelCatalogServiceTest {

    private static final List<Pattern> FORBIDDEN_JARGON = List.of(
            Pattern.compile("\\bMoE\\b", Pattern.CASE_INSENSITIVE),
            Pattern.compile("SWE-Bench", Pattern.CASE_INSENSITIVE),
            Pattern.compile("Context Window", Pattern.CASE_INSENSITIVE),
            Pattern.compile("\\bTTFT\\b", Pattern.CASE_INSENSITIVE),
            Pattern.compile("\\bFP8\\b", Pattern.CASE_INSENSITIVE),
            Pattern.compile("PreToolUse", Pattern.CASE_INSENSITIVE),
            Pattern.compile("Agent Harness", Pattern.CASE_INSENSITIVE),
            Pattern.compile("\\bMCP\\b", Pattern.CASE_INSENSITIVE),
            Pattern.compile("\\bSSRF\\b", Pattern.CASE_INSENSITIVE),
            Pattern.compile("API throughput", Pattern.CASE_INSENSITIVE),
            Pattern.compile("tokens/sec", Pattern.CASE_INSENSITIVE),
            Pattern.compile("implicit context caching", Pattern.CASE_INSENSITIVE),
            Pattern.compile("ljbclannad/fathom", Pattern.CASE_INSENSITIVE)
    );

    private final ModelCatalogService service = new ModelCatalogService();

    @Test
    void returnsAllTwelveCuratedModelsWithCompleteBilingualFieldsAndNoGeekJargon() {
        ModelCatalogResponseDto result = service.queryCatalog(null, null, null, null, null);

        assertThat(result.updatedAt()).isEqualTo("2026-12-18");
        assertThat(result.total()).isEqualTo(12);
        assertThat(result.newCount()).isEqualTo(5);
        assertThat(result.models()).hasSize(12);
        assertThat(result.categories()).hasSize(5);

        Set<String> slugs = result.models().stream().map(ModelCatalogItemDto::slug).collect(Collectors.toSet());
        assertThat(slugs).hasSize(12);

        for (ModelCatalogItemDto model : result.models()) {
            assertThat(model.slug()).isNotBlank();
            assertThat(model.name()).isNotBlank();
            assertThat(model.vendor()).isNotBlank();
            assertThat(model.vendorBadge()).isNotBlank();
            assertThat(model.vendorColor()).isNotBlank();
            assertThat(model.releasedAt()).matches("^\\d{4}-\\d{2}$");
            assertThat(model.category()).isIn("chat", "coding", "image_video", "voice_realtime", "computer_use");
            assertThat(model.categories()).contains(model.category());
            assertThat(model.accessType()).isIn("direct_cn", "overseas");
            assertThat(model.pricingTier()).isIn("free", "freemium", "paid");
            assertThat(model.hasFreeTier()).isEqualTo("free".equals(model.pricingTier()) || "freemium".equals(model.pricingTier()));
            assertThat(model.officialUrl()).startsWith("https://");
            assertThat(model.platforms()).isNotEmpty();

            assertThat(model.taglineZh()).isNotBlank();
            assertThat(model.taglineEn()).isNotBlank();
            assertThat(model.whatItDoesZh()).isNotBlank();
            assertThat(model.whatItDoesEn()).isNotBlank();
            assertThat(model.highlightsZh()).hasSize(3).allSatisfy(h -> assertThat(h).isNotBlank());
            assertThat(model.highlightsEn()).hasSize(3).allSatisfy(h -> assertThat(h).isNotBlank());
            assertThat(model.howToUseZh()).isNotBlank();
            assertThat(model.howToUseEn()).isNotBlank();
            assertThat(model.priceSummaryZh()).isNotBlank();
            assertThat(model.priceSummaryEn()).isNotBlank();
            assertThat(model.priceDetailZh()).isNotBlank();
            assertThat(model.priceDetailEn()).isNotBlank();
            assertThat(model.bestForZh()).isNotBlank();
            assertThat(model.bestForEn()).isNotBlank();

            String combinedCopy = String.join("\n",
                    model.name(),
                    model.taglineZh(), model.taglineEn(),
                    model.whatItDoesZh(), model.whatItDoesEn(),
                    String.join(" ", model.highlightsZh()),
                    String.join(" ", model.highlightsEn()),
                    model.howToUseZh(), model.howToUseEn(),
                    model.priceSummaryZh(), model.priceSummaryEn(),
                    model.priceDetailZh(), model.priceDetailEn(),
                    model.bestForZh(), model.bestForEn()
            );
            for (Pattern forbidden : FORBIDDEN_JARGON) {
                assertThat(forbidden.matcher(combinedCopy).find())
                        .as("Model %s must not contain jargon pattern %s", model.slug(), forbidden.pattern())
                        .isFalse();
            }
        }

        // Verify category tab counts strictly match filtering by each category
        for (ModelCategoryCountDto cat : result.categories()) {
            ModelCatalogResponseDto byCat = service.queryCatalog(cat.code(), null, null, null, null);
            assertThat(byCat.total()).isEqualTo(cat.count());
        }
    }

    @Test
    void filtersByCategoryAccessFreeOnlyNewOnlyAndSearchQuery() {
        ModelCatalogResponseDto directCn = service.queryCatalog("all", "direct_cn", null, null, null);
        assertThat(directCn.total()).isEqualTo(6);
        assertThat(directCn.models()).allSatisfy(m -> assertThat(m.accessType()).isEqualTo("direct_cn"));

        ModelCatalogResponseDto overseas = service.queryCatalog(null, "overseas", null, null, null);
        assertThat(overseas.total()).isEqualTo(6);
        assertThat(overseas.models()).allSatisfy(m -> assertThat(m.accessType()).isEqualTo("overseas"));

        ModelCatalogResponseDto freeOnly = service.queryCatalog(null, null, "true", null, null);
        assertThat(freeOnly.total()).isEqualTo(11);
        assertThat(freeOnly.models()).allSatisfy(m -> assertThat(m.pricingTier()).isIn("free", "freemium"));

        ModelCatalogResponseDto newOnly = service.queryCatalog(null, null, null, "true", null);
        assertThat(newOnly.total()).isEqualTo(5);
        assertThat(newOnly.newCount()).isEqualTo(5);
        assertThat(newOnly.models()).extracting(ModelCatalogItemDto::slug)
                .containsExactly(
                        "gemini-live-duplex-1",
                        "openai-skydive",
                        "qwen-image-2-1",
                        "gemini-4-neon",
                        "deepseek"
                );

        ModelCatalogResponseDto voice = service.queryCatalog("voice_realtime", null, null, null, null);
        assertThat(voice.total()).isEqualTo(2);
        assertThat(voice.models()).extracting(ModelCatalogItemDto::slug)
                .containsExactly("gemini-live-duplex-1", "doubao");

        ModelCatalogResponseDto computerUse = service.queryCatalog("computer_use", null, null, null, null);
        assertThat(computerUse.total()).isEqualTo(1);
        assertThat(computerUse.models().get(0).slug()).isEqualTo("openai-skydive");
        assertThat(computerUse.models().get(0).relatedItemId()).isEqualTo(1057L);

        // Multi-word & case-insensitive bilingual search
        ModelCatalogResponseDto searchZh = service.queryCatalog(null, null, null, null, "  语音  google ");
        assertThat(searchZh.total()).isEqualTo(1);
        assertThat(searchZh.models().get(0).slug()).isEqualTo("gemini-live-duplex-1");

        ModelCatalogResponseDto searchEn = service.queryCatalog(null, null, null, null, "PDFs");
        assertThat(searchEn.total()).isEqualTo(1);
        assertThat(searchEn.models().get(0).slug()).isEqualTo("kimi");

        // Combined filters
        ModelCatalogResponseDto combined = service.queryCatalog("image_video", "direct_cn", "true", "true", "海报");
        assertThat(combined.total()).isEqualTo(1);
        assertThat(combined.models().get(0).slug()).isEqualTo("qwen-image-2-1");
        assertThat(combined.models().get(0).relatedItemId()).isEqualTo(945L);

        // Invalid category/access gracefully ignored
        ModelCatalogResponseDto invalidFilters = service.queryCatalog("unknown_cat", "mars", "nope", "nope", "   ");
        assertThat(invalidFilters.total()).isEqualTo(12);
    }

    @Test
    void controllerReturnsPublicCacheHeadersAndExpectedJsonContract() throws Exception {
        ModelController controller = new ModelController(service);

        MockHttpServletRequest anonReq = new MockHttpServletRequest("GET", "/api/models");
        ResponseEntity<ModelCatalogResponseDto> anonResp = controller.listModels(
                null, null, null, "true", null, anonReq
        );
        assertThat(anonResp.getStatusCode().value()).isEqualTo(200);
        assertThat(anonResp.getHeaders().getFirst(HttpHeaders.CACHE_CONTROL))
                .isEqualTo("public, max-age=300, s-maxage=600, stale-while-revalidate=1200");
        assertThat(anonResp.getBody()).isNotNull();
        assertThat(anonResp.getBody().total()).isEqualTo(5);

        // Verify Jackson serializes exact JSON contract field names including isNew
        ObjectMapper mapper = new ObjectMapper();
        JsonNode root = mapper.readTree(mapper.writeValueAsString(anonResp.getBody()));
        assertThat(root.get("updatedAt").asText()).isEqualTo("2026-12-18");
        assertThat(root.get("total").asInt()).isEqualTo(5);
        assertThat(root.get("newCount").asInt()).isEqualTo(5);
        JsonNode first = root.get("models").get(0);
        assertThat(first.get("slug").asText()).isEqualTo("gemini-live-duplex-1");
        assertThat(first.has("isNew")).isTrue();
        assertThat(first.get("isNew").asBoolean()).isTrue();
        assertThat(first.get("hasFreeTier").asBoolean()).isTrue();
        assertThat(first.get("relatedItemId").asLong()).isEqualTo(1328L);

        // Authenticated request gets private, no-store
        MockHttpServletRequest authReq = new MockHttpServletRequest("GET", "/api/models");
        authReq.setAttribute(AuthContext.USER_ATTR, new AuthenticatedUser(1L, "admin", "Admin", null, "ADMIN"));
        ResponseEntity<ModelCatalogResponseDto> authResp = controller.listModels(
                null, null, null, null, null, authReq
        );
        assertThat(authResp.getHeaders().getFirst(HttpHeaders.CACHE_CONTROL))
                .isEqualTo("private, no-store");
    }
}
