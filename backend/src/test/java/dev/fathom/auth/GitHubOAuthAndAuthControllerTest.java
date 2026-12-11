package dev.fathom.auth;

import com.fasterxml.jackson.databind.ObjectMapper;
import dev.fathom.config.FathomProperties;
import dev.fathom.controller.AuthController;
import dev.fathom.dto.ApiDtos.AuthStatusResponse;
import dev.fathom.dto.ApiDtos.LoginRequest;
import dev.fathom.dto.ApiDtos.LoginResponse;
import dev.fathom.entity.UserEntity;
import dev.fathom.mapper.UserMapper;
import dev.fathom.service.UserService;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.test.web.client.MockRestServiceServer;
import org.springframework.web.client.RestClient;

import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.atomic.AtomicReference;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.*;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withSuccess;

@ExtendWith(MockitoExtension.class)
class GitHubOAuthAndAuthControllerTest {

    @Mock
    private UserMapper userMapper;

    private FathomProperties configuredProps() {
        FathomProperties props = new FathomProperties();
        props.getAuth().setAdminPassword("test-admin-pw");
        props.getAuth().setJwtSecret("test-jwt-secret-key-32-bytes-minimum!!");
        props.getAuth().setTokenTtlHours(12);
        props.getAuth().setFrontendBaseUrl("http://localhost:3000/");
        props.getAuth().getGithub().setClientId("gh-client-id-123");
        props.getAuth().getGithub().setClientSecret("gh-client-secret-456");
        props.getAuth().getGithub().setCallbackUrl("http://localhost:3000/api/auth/github/callback");
        props.getAuth().getGithub().setAdminLogins("LeJinBo, OctoAdmin");
        return props;
    }

    @Test
    void validatesStateSignatureExpiryAndSingleUseConsumption() {
        FathomProperties props = configuredProps();
        AdminTokenService tokenService = new AdminTokenService(props, new ObjectMapper());
        UserService userService = new UserService(userMapper, props);

        AtomicReference<Instant> nowRef = new AtomicReference<>(Instant.parse("2026-12-11T10:00:00Z"));
        Clock mutableClock = new Clock() {
            @Override
            public ZoneOffset getZone() {
                return ZoneOffset.UTC;
            }

            @Override
            public Clock withZone(java.time.ZoneId zone) {
                return this;
            }

            @Override
            public Instant instant() {
                return nowRef.get();
            }
        };

        GitHubOAuthService oauthService = new GitHubOAuthService(
                props, tokenService, userService, RestClient.builder().build(), mutableClock,
                "https://github.com/login/oauth/authorize",
                "https://github.com/login/oauth/access_token",
                "https://api.github.com/user"
        );

        String state = oauthService.generateState();
        assertThat(oauthService.validateState(state)).isTrue();
        assertThat(oauthService.validateState(state + "tamper")).isFalse();
        assertThat(oauthService.validateState("")).isFalse();
        assertThat(oauthService.validateState("not.a.valid.state")).isFalse();

        // Consuming succeeds once, replay fails
        assertThat(oauthService.validateAndConsumeState(state)).isTrue();
        assertThat(oauthService.validateAndConsumeState(state)).isFalse();

        // New state expires after 10 minutes
        String expiringState = oauthService.generateState();
        nowRef.set(nowRef.get().plusSeconds(601));
        assertThat(oauthService.validateState(expiringState)).isFalse();
        assertThat(oauthService.validateAndConsumeState(expiringState)).isFalse();
    }

    @Test
    void assignsAdminRoleCaseInsensitivelyFromAdminLogins() {
        FathomProperties props = configuredProps();
        UserService userService = new UserService(userMapper, props);

        assertThat(userService.resolveRoleForGitHubLogin("lejinbo")).isEqualTo("ADMIN");
        assertThat(userService.resolveRoleForGitHubLogin("LEJINBO")).isEqualTo("ADMIN");
        assertThat(userService.resolveRoleForGitHubLogin("octoadmin")).isEqualTo("ADMIN");
        assertThat(userService.resolveRoleForGitHubLogin("random-dev")).isEqualTo("USER");
        assertThat(userService.resolveRoleForGitHubLogin("")).isEqualTo("USER");
    }

    @Test
    void githubLoginReturns503WhenUnconfiguredAnd302AuthorizeUrlWhenConfigured() {
        FathomProperties unconfigured = new FathomProperties();
        AdminTokenService tokenService1 = new AdminTokenService(unconfigured, new ObjectMapper());
        UserService userService1 = new UserService(userMapper, unconfigured);
        GitHubOAuthService oauth1 = new GitHubOAuthService(unconfigured, tokenService1, userService1, RestClient.builder().build());
        AuthController controller1 = new AuthController(tokenService1, userService1, oauth1);

        ResponseEntity<?> res503 = controller1.githubLogin();
        assertThat(res503.getStatusCode()).isEqualTo(HttpStatus.SERVICE_UNAVAILABLE);
        assertThat(res503.getBody()).isInstanceOf(Map.class);
        assertThat(((Map<?, ?>) res503.getBody()).get("error")).isEqualTo("GITHUB_OAUTH_NOT_CONFIGURED");

        AuthStatusResponse meDisabled = controller1.me(new MockHttpServletRequest());
        assertThat(meDisabled.authenticated()).isFalse();
        assertThat(meDisabled.githubOAuthEnabled()).isFalse();
        assertThat(meDisabled.user()).isNull();

        // Configured -> 302 to GitHub authorize URL
        FathomProperties configured = configuredProps();
        AdminTokenService tokenService2 = new AdminTokenService(configured, new ObjectMapper());
        UserService userService2 = new UserService(userMapper, configured);
        GitHubOAuthService oauth2 = new GitHubOAuthService(configured, tokenService2, userService2, RestClient.builder().build());
        AuthController controller2 = new AuthController(tokenService2, userService2, oauth2);

        ResponseEntity<?> res302 = controller2.githubLogin();
        assertThat(res302.getStatusCode()).isEqualTo(HttpStatus.FOUND);
        String location = res302.getHeaders().getFirst(HttpHeaders.LOCATION);
        assertThat(location).startsWith("https://github.com/login/oauth/authorize?");
        assertThat(location).contains("client_id=gh-client-id-123");
        assertThat(location).contains("scope=read%3Auser");
        assertThat(location).contains("state=");
    }

    @Test
    void githubCallbackExchangesCodeUpsertsUserWithProperRoleAndRedirectsWithHashToken() {
        FathomProperties props = configuredProps();
        AdminTokenService tokenService = new AdminTokenService(props, new ObjectMapper());
        UserService userService = new UserService(userMapper, props);

        RestClient.Builder builder = RestClient.builder();
        MockRestServiceServer mockServer = MockRestServiceServer.bindTo(builder).build();

        GitHubOAuthService oauthService = new GitHubOAuthService(
                props, tokenService, userService, builder.build(), Clock.systemUTC(),
                "https://github.com/login/oauth/authorize",
                "https://github.com/login/oauth/access_token",
                "https://api.github.com/user"
        );
        AuthController controller = new AuthController(tokenService, userService, oauthService);

        // 1. Admin login via GitHub (lejinbo is in admin-logins)
        mockServer.expect(requestTo("https://github.com/login/oauth/access_token"))
                .andExpect(method(HttpMethod.POST))
                .andExpect(header(HttpHeaders.ACCEPT, MediaType.APPLICATION_JSON_VALUE))
                .andRespond(withSuccess("{\"access_token\":\"gho_test_token_1\",\"token_type\":\"bearer\"}", MediaType.APPLICATION_JSON));

        mockServer.expect(requestTo("https://api.github.com/user"))
                .andExpect(method(HttpMethod.GET))
                .andExpect(header(HttpHeaders.AUTHORIZATION, "Bearer gho_test_token_1"))
                .andExpect(header(HttpHeaders.USER_AGENT, "Fathom"))
                .andRespond(withSuccess(
                        "{\"id\":9001,\"login\":\"lejinbo\",\"name\":\"Le Jinbo\",\"avatar_url\":\"https://avatars.githubusercontent.com/u/9001\"}",
                        MediaType.APPLICATION_JSON));

        when(userMapper.selectOne(any())).thenReturn(null);
        when(userMapper.insert(any(UserEntity.class))).thenAnswer(inv -> {
            UserEntity u = inv.getArgument(0);
            u.setId(77L);
            return 1;
        });

        String state = oauthService.generateState();
        ResponseEntity<Void> callbackRes = controller.githubCallback("oauth-code-abc", state, null);
        assertThat(callbackRes.getStatusCode()).isEqualTo(HttpStatus.FOUND);
        String location = callbackRes.getHeaders().getFirst(HttpHeaders.LOCATION);
        assertThat(location).startsWith("http://localhost:3000/#auth_token=");

        String jwt = URLDecoder.decode(location.substring("http://localhost:3000/#auth_token=".length()), StandardCharsets.UTF_8);
        Optional<AdminTokenService.TokenClaims> claims = tokenService.verifyToken(jwt);
        assertThat(claims).isPresent();
        assertThat(claims.get().userId()).isEqualTo(77L);
        assertThat(claims.get().username()).isEqualTo("lejinbo");
        assertThat(claims.get().displayName()).isEqualTo("Le Jinbo");
        assertThat(claims.get().avatarUrl()).isEqualTo("https://avatars.githubusercontent.com/u/9001");
        assertThat(claims.get().role()).isEqualTo("ADMIN");

        mockServer.verify();

        // 2. Non-admin GitHub user gets role=USER
        mockServer.reset();
        mockServer.expect(requestTo("https://github.com/login/oauth/access_token"))
                .andExpect(method(HttpMethod.POST))
                .andRespond(withSuccess("{\"access_token\":\"gho_test_token_2\",\"token_type\":\"bearer\"}", MediaType.APPLICATION_JSON));

        mockServer.expect(requestTo("https://api.github.com/user"))
                .andExpect(method(HttpMethod.GET))
                .andExpect(header(HttpHeaders.AUTHORIZATION, "Bearer gho_test_token_2"))
                .andRespond(withSuccess(
                        "{\"id\":9002,\"login\":\"regular-reader\",\"name\":null,\"avatar_url\":\"https://avatars.githubusercontent.com/u/9002\"}",
                        MediaType.APPLICATION_JSON));

        when(userMapper.insert(any(UserEntity.class))).thenAnswer(inv -> {
            UserEntity u = inv.getArgument(0);
            u.setId(88L);
            return 1;
        });

        String userState = oauthService.generateState();
        ResponseEntity<Void> userCallbackRes = controller.githubCallback("oauth-code-user", userState, null);
        assertThat(userCallbackRes.getStatusCode()).isEqualTo(HttpStatus.FOUND);
        String userLocation = userCallbackRes.getHeaders().getFirst(HttpHeaders.LOCATION);
        assertThat(userLocation).startsWith("http://localhost:3000/#auth_token=");

        String userJwt = URLDecoder.decode(userLocation.substring("http://localhost:3000/#auth_token=".length()), StandardCharsets.UTF_8);
        Optional<AdminTokenService.TokenClaims> userClaims = tokenService.verifyToken(userJwt);
        assertThat(userClaims).isPresent();
        assertThat(userClaims.get().userId()).isEqualTo(88L);
        assertThat(userClaims.get().username()).isEqualTo("regular-reader");
        assertThat(userClaims.get().displayName()).isEqualTo("regular-reader");
        assertThat(userClaims.get().role()).isEqualTo("USER");
        mockServer.verify();

        // 3. Invalid state redirects cleanly to #auth_error=invalid_state
        ResponseEntity<Void> badStateRes = controller.githubCallback("oauth-code-abc", "bad.state.sig", null);
        assertThat(badStateRes.getStatusCode()).isEqualTo(HttpStatus.FOUND);
        assertThat(badStateRes.getHeaders().getFirst(HttpHeaders.LOCATION))
                .isEqualTo("http://localhost:3000/#auth_error=invalid_state");

        // 4. Denied consent redirects cleanly to #auth_error=access_denied
        ResponseEntity<Void> deniedRes = controller.githubCallback(null, null, "access_denied");
        assertThat(deniedRes.getStatusCode()).isEqualTo(HttpStatus.FOUND);
        assertThat(deniedRes.getHeaders().getFirst(HttpHeaders.LOCATION))
                .isEqualTo("http://localhost:3000/#auth_error=access_denied");
    }

    @Test
    void localAdminLoginRemainsBackwardCompatibleAndReturnsUserProfileAndExpiresInSeconds() {
        FathomProperties props = configuredProps();
        AdminTokenService tokenService = new AdminTokenService(props, new ObjectMapper());
        UserService userService = new UserService(userMapper, props);
        GitHubOAuthService oauthService = new GitHubOAuthService(props, tokenService, userService, RestClient.builder().build());
        AuthController controller = new AuthController(tokenService, userService, oauthService);

        UserEntity adminEntity = new UserEntity();
        adminEntity.setId(1L);
        adminEntity.setUsername("admin");
        adminEntity.setDisplayName("Admin");
        adminEntity.setRole("ADMIN");
        when(userMapper.selectOne(any())).thenReturn(adminEntity);
        when(userMapper.selectById(1L)).thenReturn(adminEntity);

        // Wrong password -> 401
        ResponseEntity<?> wrongPw = controller.login(new LoginRequest("wrong-password"));
        assertThat(wrongPw.getStatusCode()).isEqualTo(HttpStatus.UNAUTHORIZED);

        // Valid password -> 200 with token, user profile, expiresInSeconds
        ResponseEntity<?> ok = controller.login(new LoginRequest("test-admin-pw"));
        assertThat(ok.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(ok.getBody()).isInstanceOf(LoginResponse.class);
        LoginResponse body = (LoginResponse) ok.getBody();
        assertThat(body.authenticated()).isTrue();
        assertThat(body.expiresInSeconds()).isEqualTo(12 * 3600L);
        assertThat(body.user().id()).isEqualTo(1L);
        assertThat(body.user().username()).isEqualTo("admin");
        assertThat(body.user().displayName()).isEqualTo("Admin");
        assertThat(body.user().role()).isEqualTo("ADMIN");

        // Verify /api/auth/me with authenticated request attribute
        Optional<AdminTokenService.TokenClaims> verified = tokenService.verifyToken(body.token());
        assertThat(verified).isPresent();
        MockHttpServletRequest meReq = new MockHttpServletRequest("GET", "/api/auth/me");
        meReq.setAttribute(AdminAuthFilter.ADMIN_ATTR, verified.get());
        meReq.setAttribute(AuthContext.USER_ATTR, verified.get().toAuthenticatedUser());

        AuthStatusResponse me = controller.me(meReq);
        assertThat(me.authenticated()).isTrue();
        assertThat(me.githubOAuthEnabled()).isTrue();
        assertThat(me.user()).isNotNull();
        assertThat(me.user().username()).isEqualTo("admin");
        assertThat(me.user().role()).isEqualTo("ADMIN");
    }
}
