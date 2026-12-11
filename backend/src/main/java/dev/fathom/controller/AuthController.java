package dev.fathom.controller;

import dev.fathom.auth.AdminAuthFilter;
import dev.fathom.auth.AdminTokenService;
import dev.fathom.dto.ApiDtos.AuthStatusResponse;
import dev.fathom.dto.ApiDtos.LoginRequest;
import dev.fathom.dto.ApiDtos.LoginResponse;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.util.Map;

@RestController
@RequestMapping("/api/auth")
public class AuthController {

    private final AdminTokenService tokenService;

    public AuthController(AdminTokenService tokenService) {
        this.tokenService = tokenService;
    }

    @PostMapping("/login")
    public ResponseEntity<?> login(@Valid @RequestBody LoginRequest request) {
        if (!tokenService.verifyPassword(request.password())) {
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED)
                    .body(Map.of("error", "INVALID_CREDENTIALS", "message", "Invalid admin password."));
        }
        AdminTokenService.TokenResult issued = tokenService.issueAdminToken();
        return ResponseEntity.ok(new LoginResponse(issued.token(), issued.expiresAt().toString(), true));
    }

    @GetMapping("/me")
    public AuthStatusResponse me(HttpServletRequest request) {
        Object attr = request.getAttribute(AdminAuthFilter.ADMIN_ATTR);
        if (attr instanceof AdminTokenService.TokenClaims claims) {
            return new AuthStatusResponse(true, claims.role(), claims.expiresAt().toString());
        }
        return new AuthStatusResponse(false, "VISITOR", null);
    }
}
