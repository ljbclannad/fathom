package dev.fathom.auth;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import dev.fathom.config.FathomProperties;
import dev.fathom.entity.UserEntity;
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

    /**
     * Backward-compatible convenience method for issuing a local admin token.
     */
    public TokenResult issueAdminToken() {
        return issueToken(new AuthenticatedUser(1L, "admin", "Admin", null, "ADMIN"));
    }

    public TokenResult issueToken(UserEntity user) {
        if (user == null || user.getId() == null) {
            throw new IllegalArgumentException("User with valid id is required to issue token");
        }
        return issueToken(AuthenticatedUser.from(user));
    }

    public TokenResult issueToken(AuthenticatedUser user) {
        if (user == null || user.id() == null) {
            throw new IllegalArgumentException("AuthenticatedUser with valid id is required");
        }
        String normalizedRole = normalizeRole(user.role());
        if (normalizedRole == null) {
            throw new IllegalArgumentException("Unsupported user role: " + user.role());
        }
        Instant now = Instant.now();
        long ttlSeconds = Math.max(60L, properties.getAuth().getTokenTtlHours() * 3600L);
        Instant expiresAt = now.plusSeconds(ttlSeconds);
        try {
            Map<String, Object> header = Map.of("alg", "HS256", "typ", "JWT");
            Map<String, Object> payload = new LinkedHashMap<>();
            payload.put("sub", user.username() != null ? user.username() : String.valueOf(user.id()));
            payload.put("userId", user.id());
            payload.put("username", user.username());
            if (user.displayName() != null) {
                payload.put("displayName", user.displayName());
            }
            if (user.avatarUrl() != null) {
                payload.put("avatarUrl", user.avatarUrl());
            }
            payload.put("role", normalizedRole);
            payload.put("iat", now.getEpochSecond());
            payload.put("exp", expiresAt.getEpochSecond());

            String encodedHeader = base64Url(objectMapper.writeValueAsBytes(header));
            String encodedPayload = base64Url(objectMapper.writeValueAsBytes(payload));
            String signingInput = encodedHeader + "." + encodedPayload;
            String signature = base64Url(hmacSha256(signingInput));
            return new TokenResult(signingInput + "." + signature, expiresAt, ttlSeconds);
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
            String role = normalizeRole(payload.path("role").asText(""));
            if (role == null) {
                return Optional.empty();
            }

            Long userId = payload.hasNonNull("userId") && payload.get("userId").canConvertToLong()
                    ? payload.get("userId").asLong()
                    : null;
            if (userId == null) {
                return Optional.empty();
            }

            String username = payload.hasNonNull("username") ? payload.get("username").asText() : sub;
            String displayName = payload.hasNonNull("displayName") ? payload.get("displayName").asText() : username;
            String avatarUrl = payload.hasNonNull("avatarUrl") ? payload.get("avatarUrl").asText() : null;

            return Optional.of(new TokenClaims(
                    userId,
                    username,
                    displayName,
                    avatarUrl,
                    sub,
                    role,
                    Instant.ofEpochSecond(exp)
            ));
        } catch (Exception e) {
            return Optional.empty();
        }
    }

    public byte[] hmacSha256(String input) throws Exception {
        String secret = properties.getAuth().getJwtSecret();
        if (secret == null || secret.isBlank()) {
            secret = "fathom-fallback-secret-" + properties.getAuth().getAdminPassword();
        }
        Mac mac = Mac.getInstance(HMAC_ALGORITHM);
        mac.init(new SecretKeySpec(secret.getBytes(StandardCharsets.UTF_8), HMAC_ALGORITHM));
        return mac.doFinal(input.getBytes(StandardCharsets.UTF_8));
    }

    private static String normalizeRole(String raw) {
        if (raw == null) {
            return null;
        }
        if ("ADMIN".equalsIgnoreCase(raw)) {
            return "ADMIN";
        }
        if ("USER".equalsIgnoreCase(raw)) {
            return "USER";
        }
        return null;
    }

    private static String base64Url(byte[] bytes) {
        return Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
    }

    public record TokenResult(String token, Instant expiresAt, long expiresInSeconds) {}

    public record TokenClaims(
            Long userId,
            String username,
            String displayName,
            String avatarUrl,
            String subject,
            String role,
            Instant expiresAt
    ) {
        public boolean isAdmin() {
            return "ADMIN".equalsIgnoreCase(role);
        }

        public AuthenticatedUser toAuthenticatedUser() {
            return new AuthenticatedUser(userId, username, displayName, avatarUrl, role);
        }
    }
}
