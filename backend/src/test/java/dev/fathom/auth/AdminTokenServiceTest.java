package dev.fathom.auth;

import com.fasterxml.jackson.databind.ObjectMapper;
import dev.fathom.config.FathomProperties;
import org.junit.jupiter.api.Test;

import java.util.Optional;

import static org.assertj.core.api.Assertions.assertThat;

class AdminTokenServiceTest {

    @Test
    void issuesAndVerifiesSignedJwtAndRejectsTampering() {
        FathomProperties props = new FathomProperties();
        props.getAuth().setAdminPassword("super-secret");
        props.getAuth().setJwtSecret("unit-test-hmac-secret-at-least-32-bytes!");
        props.getAuth().setTokenTtlHours(24);

        AdminTokenService service = new AdminTokenService(props, new ObjectMapper());

        assertThat(service.verifyPassword("super-secret")).isTrue();
        assertThat(service.verifyPassword("wrong")).isFalse();

        AdminTokenService.TokenResult issued = service.issueAdminToken();
        Optional<AdminTokenService.TokenClaims> claims = service.verifyToken(issued.token());

        assertThat(claims).isPresent();
        assertThat(claims.get().role()).isEqualTo("ADMIN");

        // Tamper signature
        String tampered = issued.token().substring(0, issued.token().length() - 2) + "xx";
        assertThat(service.verifyToken(tampered)).isEmpty();
    }
}
