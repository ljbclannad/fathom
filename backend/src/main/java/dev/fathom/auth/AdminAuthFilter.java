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
import java.util.regex.Pattern;

/**
 * Parses Bearer JWT on all requests (populating request-scoped AuthenticatedUser when valid)
 * and enforces Fathom's 3-tier role separation:
 * 1. Public GET / Auth endpoints (no token required; anonymous views never leak user notes).
 * 2. Authenticated USER or ADMIN endpoints (bookmarks, read-state, personal notes).
 * 3. ADMIN-only endpoints (sources, ingest, AI Q&A, digest generation, webhooks).
 */
@Component
@Order(Ordered.HIGHEST_PRECEDENCE + 10)
public class AdminAuthFilter extends OncePerRequestFilter {

    public static final String ADMIN_ATTR = "fathom.admin.claims";
    private static final Pattern ITEM_NOTE_PATTERN = Pattern.compile("^/api/items/[^/]+/note$");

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
        String path = normalizePath(request.getRequestURI());
        String method = request.getMethod();

        // Always parse valid Bearer token if present so public endpoints can personalize for authenticated users
        Optional<AdminTokenService.TokenClaims> claims = extractBearerToken(request)
                .flatMap(tokenService::verifyToken);
        claims.ifPresent(c -> {
            request.setAttribute(ADMIN_ATTR, c);
            request.setAttribute(AuthContext.USER_ATTR, c.toAuthenticatedUser());
        });

        if (!path.startsWith("/api/")) {
            filterChain.doFilter(request, response);
            return;
        }

        if ("OPTIONS".equalsIgnoreCase(method) || "HEAD".equalsIgnoreCase(method)) {
            filterChain.doFilter(request, response);
            return;
        }

        if ("/api/auth/login".equals(path) && "POST".equalsIgnoreCase(method)) {
            filterChain.doFilter(request, response);
            return;
        }

        boolean isAdminOnlyGet = "GET".equalsIgnoreCase(method)
                && ("/api/webhooks".equals(path) || path.startsWith("/api/webhooks/"));

        if ("GET".equalsIgnoreCase(method) && !isAdminOnlyGet) {
            filterChain.doFilter(request, response);
            return;
        }

        boolean isUserScopedWrite = isUserScopedEndpoint(method, path);

        if (claims.isEmpty()) {
            response.setStatus(HttpServletResponse.SC_UNAUTHORIZED);
            response.setContentType(MediaType.APPLICATION_JSON_VALUE);
            objectMapper.writeValue(response.getWriter(), Map.of(
                    "error", isUserScopedWrite ? "AUTH_REQUIRED" : "ADMIN_AUTH_REQUIRED",
                    "message", isUserScopedWrite
                            ? "Authentication required for bookmarks, read state, and notes. Sign in via GitHub OAuth or POST /api/auth/login."
                            : "Admin Bearer token required for administrative operations. Authenticate via POST /api/auth/login or GitHub OAuth."
            ));
            return;
        }

        if (!isUserScopedWrite && !claims.get().isAdmin()) {
            response.setStatus(HttpServletResponse.SC_FORBIDDEN);
            response.setContentType(MediaType.APPLICATION_JSON_VALUE);
            objectMapper.writeValue(response.getWriter(), Map.of(
                    "error", "ADMIN_ROLE_REQUIRED",
                    "message", "Admin role is required for this operation."
            ));
            return;
        }

        filterChain.doFilter(request, response);
    }

    private boolean isUserScopedEndpoint(String method, String path) {
        if ("POST".equalsIgnoreCase(method) && "/api/items/mark-read".equals(path)) {
            return true;
        }
        return ("PUT".equalsIgnoreCase(method) || "POST".equalsIgnoreCase(method))
                && ITEM_NOTE_PATTERN.matcher(path).matches();
    }

    private String normalizePath(String uri) {
        if (uri == null || uri.isEmpty()) {
            return "/";
        }
        if (uri.length() > 1 && uri.endsWith("/")) {
            return uri.substring(0, uri.length() - 1);
        }
        return uri;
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
