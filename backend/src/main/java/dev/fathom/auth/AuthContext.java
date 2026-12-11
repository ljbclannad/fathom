package dev.fathom.auth;

import jakarta.servlet.http.HttpServletRequest;

import java.util.Optional;

public final class AuthContext {

    public static final String USER_ATTR = "fathom.auth.user";
    public static final String CLAIMS_ATTR = AdminAuthFilter.ADMIN_ATTR;

    private AuthContext() {}

    public static Optional<AuthenticatedUser> getUser(HttpServletRequest request) {
        if (request == null) {
            return Optional.empty();
        }
        Object attr = request.getAttribute(USER_ATTR);
        if (attr instanceof AuthenticatedUser user) {
            return Optional.of(user);
        }
        return Optional.empty();
    }

    public static Long getUserId(HttpServletRequest request) {
        return getUser(request).map(AuthenticatedUser::id).orElse(null);
    }

    public static AuthenticatedUser requireUser(HttpServletRequest request) {
        return getUser(request).orElseThrow(() ->
                new UnauthorizedException("Authentication required. Sign in via GitHub OAuth or POST /api/auth/login."));
    }

    public static Optional<AdminTokenService.TokenClaims> getClaims(HttpServletRequest request) {
        if (request == null) {
            return Optional.empty();
        }
        Object attr = request.getAttribute(CLAIMS_ATTR);
        if (attr instanceof AdminTokenService.TokenClaims claims) {
            return Optional.of(claims);
        }
        return Optional.empty();
    }
}
