package dev.fathom.auth;

import com.fasterxml.jackson.databind.JsonNode;
import dev.fathom.config.FathomProperties;
import dev.fathom.entity.UserEntity;
import dev.fathom.service.UserService;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.stereotype.Service;
import org.springframework.web.client.RestClient;

import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.time.Clock;
import java.time.Instant;
import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

@Service
public class GitHubOAuthService {

    private static final Logger log = LoggerFactory.getLogger(GitHubOAuthService.class);
    private static final long STATE_TTL_SECONDS = 600L; // 10 minutes
    private static final String STATE_DOMAIN_PREFIX = "fathom-github-oauth-state:";
    private static final String DEFAULT_AUTHORIZE_URL = "https://github.com/login/oauth/authorize";
    private static final String DEFAULT_TOKEN_URL = "https://github.com/login/oauth/access_token";
    private static final String DEFAULT_USER_API_URL = "https://api.github.com/user";

    private final FathomProperties properties;
    private final AdminTokenService tokenService;
    private final UserService userService;
    private final RestClient restClient;
    private final Clock clock;
    private final SecureRandom secureRandom = new SecureRandom();
    private final ConcurrentHashMap<String, Long> consumedNonces = new ConcurrentHashMap<>();

    private final String authorizeUrl;
    private final String tokenUrl;
    private final String userApiUrl;

    @Autowired
    public GitHubOAuthService(FathomProperties properties,
                              AdminTokenService tokenService,
                              UserService userService,
                              RestClient restClient) {
        this(properties, tokenService, userService, restClient, Clock.systemUTC(),
                DEFAULT_AUTHORIZE_URL, DEFAULT_TOKEN_URL, DEFAULT_USER_API_URL);
    }

    GitHubOAuthService(FathomProperties properties,
                       AdminTokenService tokenService,
                       UserService userService,
                       RestClient restClient,
                       Clock clock,
                       String authorizeUrl,
                       String tokenUrl,
                       String userApiUrl) {
        this.properties = properties;
        this.tokenService = tokenService;
        this.userService = userService;
        this.restClient = restClient;
        this.clock = clock;
        this.authorizeUrl = authorizeUrl;
        this.tokenUrl = tokenUrl;
        this.userApiUrl = userApiUrl;
    }

    public boolean isEnabled() {
        return properties.getAuth().getGithub().isConfigured();
    }

    public String generateState() {
        byte[] nonceBytes = new byte[18];
        secureRandom.nextBytes(nonceBytes);
        String nonce = Base64.getUrlEncoder().withoutPadding().encodeToString(nonceBytes);
        long exp = Instant.now(clock).getEpochSecond() + STATE_TTL_SECONDS;
        String payload = nonce + "." + exp;
        try {
            String sig = Base64.getUrlEncoder().withoutPadding()
                    .encodeToString(tokenService.hmacSha256(STATE_DOMAIN_PREFIX + payload));
            return payload + "." + sig;
        } catch (Exception e) {
            throw new IllegalStateException("Failed to sign OAuth state", e);
        }
    }

    public boolean validateState(String state) {
        return verifyStateInternal(state, false);
    }

    public boolean validateAndConsumeState(String state) {
        return verifyStateInternal(state, true);
    }

    private boolean verifyStateInternal(String state, boolean consume) {
        if (state == null || state.isBlank()) {
            return false;
        }
        String[] parts = state.split("\\.");
        if (parts.length != 3) {
            return false;
        }
        String nonce = parts[0];
        String expStr = parts[1];
        String providedSigStr = parts[2];
        if (nonce.isBlank() || expStr.isBlank() || providedSigStr.isBlank()) {
            return false;
        }
        try {
            long exp = Long.parseLong(expStr);
            long now = Instant.now(clock).getEpochSecond();
            if (exp <= now) {
                return false;
            }
            String payload = nonce + "." + expStr;
            byte[] expectedSig = tokenService.hmacSha256(STATE_DOMAIN_PREFIX + payload);
            byte[] providedSig = Base64.getUrlDecoder().decode(providedSigStr);
            if (!MessageDigest.isEqual(expectedSig, providedSig)) {
                return false;
            }

            pruneExpiredNonces(now);
            if (consume) {
                return consumedNonces.putIfAbsent(nonce, exp) == null;
            }
            return !consumedNonces.containsKey(nonce);
        } catch (Exception e) {
            return false;
        }
    }

    private void pruneExpiredNonces(long nowEpochSec) {
        consumedNonces.entrySet().removeIf(entry -> entry.getValue() <= nowEpochSec);
    }

    public String buildAuthorizeUrl(String state) {
        FathomProperties.Auth.GithubOAuth gh = properties.getAuth().getGithub();
        return authorizeUrl
                + "?client_id=" + urlEncode(gh.getClientId().trim())
                + "&redirect_uri=" + urlEncode(gh.getCallbackUrl().trim())
                + "&scope=" + urlEncode("read:user")
                + "&state=" + urlEncode(state);
    }

    private static String urlEncode(String value) {
        return URLEncoder.encode(value, StandardCharsets.UTF_8);
    }

    public String buildFrontendTokenRedirectUrl(String jwt) {
        String base = normalizedFrontendBaseUrl();
        String encoded = URLEncoder.encode(jwt, StandardCharsets.UTF_8);
        return base + "/#auth_token=" + encoded;
    }

    public String buildFrontendErrorRedirectUrl(String reason) {
        String base = normalizedFrontendBaseUrl();
        String safeReason = (reason == null || reason.isBlank()) ? "oauth_failed" : reason.trim();
        String encoded = URLEncoder.encode(safeReason, StandardCharsets.UTF_8);
        return base + "/#auth_error=" + encoded;
    }

    public OAuthCallbackResult handleCallback(String code, String state, String error) {
        if (!isEnabled()) {
            return OAuthCallbackResult.error(buildFrontendErrorRedirectUrl("oauth_not_configured"));
        }
        if (error != null && !error.isBlank()) {
            return OAuthCallbackResult.error(buildFrontendErrorRedirectUrl(error));
        }
        if (code == null || code.isBlank()) {
            return OAuthCallbackResult.error(buildFrontendErrorRedirectUrl("missing_code"));
        }
        if (!validateAndConsumeState(state)) {
            return OAuthCallbackResult.error(buildFrontendErrorRedirectUrl("invalid_state"));
        }

        try {
            String accessToken = exchangeCodeForAccessToken(code.trim());
            if (accessToken == null || accessToken.isBlank()) {
                return OAuthCallbackResult.error(buildFrontendErrorRedirectUrl("token_exchange_failed"));
            }

            GitHubUserProfile profile = fetchGitHubUserProfile(accessToken);
            if (profile == null || profile.githubId() == null || profile.login() == null) {
                return OAuthCallbackResult.error(buildFrontendErrorRedirectUrl("profile_fetch_failed"));
            }

            UserEntity user = userService.upsertGitHubUser(
                    profile.githubId(),
                    profile.login(),
                    profile.name(),
                    profile.avatarUrl()
            );
            AdminTokenService.TokenResult issued = tokenService.issueToken(user);
            return OAuthCallbackResult.success(buildFrontendTokenRedirectUrl(issued.token()), user, issued);
        } catch (Exception e) {
            log.warn("GitHub OAuth callback exchange failed: {}", e.getMessage());
            return OAuthCallbackResult.error(buildFrontendErrorRedirectUrl("oauth_exchange_failed"));
        }
    }

    private String exchangeCodeForAccessToken(String code) {
        FathomProperties.Auth.GithubOAuth gh = properties.getAuth().getGithub();
        Map<String, String> body = new LinkedHashMap<>();
        body.put("client_id", gh.getClientId().trim());
        body.put("client_secret", gh.getClientSecret().trim());
        body.put("code", code);
        if (gh.getCallbackUrl() != null && !gh.getCallbackUrl().isBlank()) {
            body.put("redirect_uri", gh.getCallbackUrl().trim());
        }

        JsonNode response = restClient.post()
                .uri(tokenUrl)
                .header(HttpHeaders.ACCEPT, MediaType.APPLICATION_JSON_VALUE)
                .header(HttpHeaders.USER_AGENT, "Fathom")
                .contentType(MediaType.APPLICATION_JSON)
                .body(body)
                .retrieve()
                .body(JsonNode.class);

        if (response == null || response.hasNonNull("error")) {
            return null;
        }
        String accessToken = response.path("access_token").asText("");
        return accessToken.isBlank() ? null : accessToken;
    }

    private GitHubUserProfile fetchGitHubUserProfile(String accessToken) {
        JsonNode response = restClient.get()
                .uri(userApiUrl)
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + accessToken)
                .header(HttpHeaders.ACCEPT, "application/vnd.github+json")
                .header(HttpHeaders.USER_AGENT, "Fathom")
                .retrieve()
                .body(JsonNode.class);

        if (response == null) {
            return null;
        }
        String id = response.hasNonNull("id") ? response.get("id").asText() : null;
        String login = response.hasNonNull("login") ? response.get("login").asText() : null;
        if (id == null || id.isBlank() || login == null || login.isBlank()) {
            return null;
        }
        String name = response.hasNonNull("name") ? response.get("name").asText() : null;
        String avatarUrl = response.hasNonNull("avatar_url") ? response.get("avatar_url").asText() : null;
        return new GitHubUserProfile(id, login, name, avatarUrl);
    }

    private String normalizedFrontendBaseUrl() {
        String raw = properties.getAuth().getFrontendBaseUrl();
        if (raw == null || raw.isBlank()) {
            return "http://localhost:3000";
        }
        return raw.trim().replaceAll("/+$", "");
    }

    public record GitHubUserProfile(String githubId, String login, String name, String avatarUrl) {}

    public record OAuthCallbackResult(
            boolean ok,
            String redirectUrl,
            UserEntity user,
            AdminTokenService.TokenResult token
    ) {
        public static OAuthCallbackResult success(String redirectUrl, UserEntity user, AdminTokenService.TokenResult token) {
            return new OAuthCallbackResult(true, redirectUrl, user, token);
        }

        public static OAuthCallbackResult error(String redirectUrl) {
            return new OAuthCallbackResult(false, redirectUrl, null, null);
        }
    }
}
