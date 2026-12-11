package dev.fathom.auth;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import dev.fathom.config.FathomProperties;
import org.springframework.stereotype.Service;

import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.Instant;
import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Optional;

@Service
public class AdminTokenService {

    private static final String HMAC_ALGORITHM = "HmacSHA256";
    private final FathomProperties properties;
    private final ObjectMapper objectMapper;

    public AdminTokenService(FathomProperties properties, ObjectMapper objectMapper) {
        this.properties = properties;
        this.objectMapper = objectMapper;
    }

    public boolean verifyPassword(String rawPassword) {
        if (rawPassword == null || properties.getAuth().getAdminPassword() == null) {
            return false;
        }
        byte[] actual = rawPassword.getBytes(StandardCharsets.UTF_8);
        byte[] expected = properties.getAuth().getAdminPassword().getBytes(StandardCharsets.UTF_8);
        return MessageDigest.isEqual(actual, expected);
    }

    public TokenResult issueAdminToken() {
        Instant now = Instant.now();
        Instant expiresAt = now.plusSeconds(properties.getAuth().getTokenTtlHours() * 3600L);
        try {
            Map<String, Object> header = Map.of("alg", "HS256", "typ", "JWT");
            Map<String, Object> payload = new LinkedHashMap<>();
            payload.put("sub", "fathom-admin");
            payload.put("role", "ADMIN");
            payload.put("iat", now.getEpochSecond());
            payload.put("exp", expiresAt.getEpochSecond());

            String encodedHeader = base64Url(objectMapper.writeValueAsBytes(header));
            String encodedPayload = base64Url(objectMapper.writeValueAsBytes(payload));
            String signingInput = encodedHeader + "." + encodedPayload;
            String signature = base64Url(hmacSha256(signingInput));
            return new TokenResult(signingInput + "." + signature, expiresAt);
        } catch (Exception e) {
            throw new IllegalStateException("Failed to issue JWT token", e);
        }
    }

    public Optional<TokenClaims> verifyToken(String token) {
        if (token == null || token.isBlank()) {
            return Optional.empty();
        }
        String[] parts = token.split("\\.");
        if (parts.length != 3) {
            return Optional.empty();
        }
        try {
            String signingInput = parts[0] + "." + parts[1];
            byte[] expectedSig = hmacSha256(signingInput);
            byte[] providedSig = Base64.getUrlDecoder().decode(parts[2]);
            if (!MessageDigest.isEqual(expectedSig, providedSig)) {
                return Optional.empty();
            }

            byte[] payloadBytes = Base64.getUrlDecoder().decode(parts[1]);
            JsonNode payload = objectMapper.readTree(payloadBytes);
            long exp = payload.path("exp").asLong(0);
            if (exp <= Instant.now().getEpochSecond()) {
                return Optional.empty();
            }
            String sub = payload.path("sub").asText("");
            String role = payload.path("role").asText("");
            if (!"ADMIN".equals(role)) {
                return Optional.empty();
            }
            return Optional.of(new TokenClaims(sub, role, Instant.ofEpochSecond(exp)));
        } catch (Exception e) {
            return Optional.empty();
        }
    }

    private byte[] hmacSha256(String input) throws Exception {
        String secret = properties.getAuth().getJwtSecret();
        if (secret == null || secret.isBlank()) {
            secret = "fathom-fallback-secret-" + properties.getAuth().getAdminPassword();
        }
        Mac mac = Mac.getInstance(HMAC_ALGORITHM);
        mac.init(new SecretKeySpec(secret.getBytes(StandardCharsets.UTF_8), HMAC_ALGORITHM));
        return mac.doFinal(input.getBytes(StandardCharsets.UTF_8));
    }

    private static String base64Url(byte[] bytes) {
        return Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
    }

    public record TokenResult(String token, Instant expiresAt) {}

    public record TokenClaims(String subject, String role, Instant expiresAt) {}
}
