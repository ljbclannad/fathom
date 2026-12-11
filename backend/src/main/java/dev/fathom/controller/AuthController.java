package dev.fathom.controller;

import dev.fathom.auth.AdminTokenService;
import dev.fathom.auth.AuthContext;
import dev.fathom.auth.AuthenticatedUser;
import dev.fathom.auth.GitHubOAuthService;
import dev.fathom.dto.ApiDtos.AuthStatusResponse;
import dev.fathom.dto.ApiDtos.LoginRequest;
import dev.fathom.dto.ApiDtos.LoginResponse;
import dev.fathom.dto.ApiDtos.UserProfileDto;
import dev.fathom.entity.UserEntity;
import dev.fathom.service.UserService;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.net.URI;
import java.util.Map;
import java.util.Optional;

@RestController
@RequestMapping("/api/auth")
public class AuthController {

    private final AdminTokenService tokenService;
    private final UserService userService;
    private final GitHubOAuthService gitHubOAuthService;

    public AuthController(AdminTokenService tokenService,
                          UserService userService,
                          GitHubOAuthService gitHubOAuthService) {
        this.tokenService = tokenService;
        this.userService = userService;
        this.gitHubOAuthService = gitHubOAuthService;
    }

    @PostMapping("/login")
    public ResponseEntity<?> login(@Valid @RequestBody LoginRequest request) {
        if (!tokenService.verifyPassword(request.password())) {
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED)
                    .body(Map.of("error", "INVALID_CREDENTIALS", "message", "Invalid admin password."));
        }
        UserEntity adminUser = userService.ensureLocalAdminUser();
        AdminTokenService.TokenResult issued = tokenService.issueToken(adminUser);
        UserProfileDto profile = AuthenticatedUser.from(adminUser).toProfileDto();
        return ResponseEntity.ok(new LoginResponse(
                issued.token(),
                profile,
                issued.expiresInSeconds(),
                issued.expiresAt().toString(),
                true
        ));
    }

    @GetMapping("/me")
    public AuthStatusResponse me(HttpServletRequest request) {
        boolean githubEnabled = gitHubOAuthService.isEnabled();
        Optional<AuthenticatedUser> currentUser = AuthContext.getUser(request);
        Optional<AdminTokenService.TokenClaims> claims = AuthContext.getClaims(request);

        if (currentUser.isPresent()) {
            AuthenticatedUser effective = userService.findById(currentUser.get().id())
                    .map(AuthenticatedUser::from)
                    .orElse(currentUser.get());
            String expiresAt = claims.map(c -> c.expiresAt().toString()).orElse(null);
            return new AuthStatusResponse(
                    true,
                    githubEnabled,
                    effective.toProfileDto(),
                    effective.role(),
                    expiresAt
            );
        }
        return new AuthStatusResponse(false, githubEnabled, null, "VISITOR", null);
    }

    @GetMapping("/github/login")
    public ResponseEntity<?> githubLogin() {
        if (!gitHubOAuthService.isEnabled()) {
            return ResponseEntity.status(HttpStatus.SERVICE_UNAVAILABLE)
                    .body(Map.of(
                            "error", "GITHUB_OAUTH_NOT_CONFIGURED",
                            "message", "GitHub OAuth is not configured. Set FATHOM_GITHUB_OAUTH_CLIENT_ID and FATHOM_GITHUB_OAUTH_CLIENT_SECRET."
                    ));
        }
        String state = gitHubOAuthService.generateState();
        String authorizeUrl = gitHubOAuthService.buildAuthorizeUrl(state);
        return ResponseEntity.status(HttpStatus.FOUND)
                .header(HttpHeaders.LOCATION, URI.create(authorizeUrl).toString())
                .build();
    }

    @GetMapping("/github/callback")
    public ResponseEntity<Void> githubCallback(
            @RequestParam(required = false) String code,
            @RequestParam(required = false) String state,
            @RequestParam(required = false) String error) {
        GitHubOAuthService.OAuthCallbackResult result = gitHubOAuthService.handleCallback(code, state, error);
        return ResponseEntity.status(HttpStatus.FOUND)
                .header(HttpHeaders.LOCATION, result.redirectUrl())
                .build();
    }
}
