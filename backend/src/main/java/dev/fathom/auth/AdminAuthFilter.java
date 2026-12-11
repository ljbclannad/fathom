package dev.fathom.auth;

import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
import org.springframework.http.MediaType;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

import java.io.IOException;
import java.util.Map;
import java.util.Optional;

/**
 * Enforces Public Read-Only + Admin Auth:
 * - Public GET/HEAD/OPTIONS endpoints remain open for safe public browsing.
 * - POST /api/auth/login is public so the owner can authenticate.
 * - All other mutating/expensive /api/** endpoints require a valid Admin Bearer JWT.
 */
@Component
@Order(Ordered.HIGHEST_PRECEDENCE + 10)
public class AdminAuthFilter extends OncePerRequestFilter {

    public static final String ADMIN_ATTR = "fathom.admin.claims";

    private final AdminTokenService tokenService;
    private final ObjectMapper objectMapper;

    public AdminAuthFilter(AdminTokenService tokenService, ObjectMapper objectMapper) {
        this.tokenService = tokenService;
        this.objectMapper = objectMapper;
    }

    @Override
    protected void doFilterInternal(HttpServletRequest request,
                                    HttpServletResponse response,
                                    FilterChain filterChain) throws ServletException, IOException {
        String path = request.getRequestURI();
        String method = request.getMethod();

        // Extract bearer token if present (even on GET endpoints like /api/auth/me)
        Optional<AdminTokenService.TokenClaims> claims = extractBearerToken(request)
                .flatMap(tokenService::verifyToken);
        claims.ifPresent(c -> request.setAttribute(ADMIN_ATTR, c));

        if (!path.startsWith("/api/")) {
            filterChain.doFilter(request, response);
            return;
        }

        boolean isProtectedGet = "GET".equalsIgnoreCase(method)
                && ("/api/webhooks".equals(path) || path.startsWith("/api/webhooks/"));

        if ("OPTIONS".equalsIgnoreCase(method)
                || "HEAD".equalsIgnoreCase(method)
                || ("GET".equalsIgnoreCase(method) && !isProtectedGet)) {
            filterChain.doFilter(request, response);
            return;
        }

        if ("/api/auth/login".equals(path) && "POST".equalsIgnoreCase(method)) {
            filterChain.doFilter(request, response);
            return;
        }

        if (claims.isEmpty()) {
            response.setStatus(HttpServletResponse.SC_UNAUTHORIZED);
            response.setContentType(MediaType.APPLICATION_JSON_VALUE);
            objectMapper.writeValue(response.getWriter(), Map.of(
                    "error", "ADMIN_AUTH_REQUIRED",
                    "message", "Admin Bearer token required for write or fetch operations. Authenticate via POST /api/auth/login."
            ));
            return;
        }

        filterChain.doFilter(request, response);
    }

    private Optional<String> extractBearerToken(HttpServletRequest request) {
        String auth = request.getHeader("Authorization");
        if (auth != null && auth.startsWith("Bearer ")) {
            String token = auth.substring("Bearer ".length()).trim();
            if (!token.isEmpty()) {
                return Optional.of(token);
            }
        }
        return Optional.empty();
    }
}
