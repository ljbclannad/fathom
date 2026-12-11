package dev.fathom.auth;

import com.fasterxml.jackson.databind.ObjectMapper;
import dev.fathom.config.FathomProperties;
import dev.fathom.entity.UserEntity;
import org.junit.jupiter.api.Test;

import java.util.Optional;

import static org.assertj.core.api.Assertions.assertThat;

class AdminTokenServiceTest {

    @Test
    void issuesAndVerifiesSignedJwtForAdminAndStandardUsersAndRejectsTampering() {
        FathomProperties props = new FathomProperties();
        props.getAuth().setAdminPassword("super-secret");
        props.getAuth().setJwtSecret("unit-test-hmac-secret-at-least-32-bytes!");
        props.getAuth().setTokenTtlHours(24);

        AdminTokenService service = new AdminTokenService(props, new ObjectMapper());

        assertThat(service.verifyPassword("super-secret")).isTrue();
        assertThat(service.verifyPassword("wrong")).isFalse();

        // Admin token (backward-compatible helper)
        AdminTokenService.TokenResult adminIssued = service.issueAdminToken();
        assertThat(adminIssued.expiresInSeconds()).isEqualTo(24 * 3600L);
        Optional<AdminTokenService.TokenClaims> adminClaims = service.verifyToken(adminIssued.token());
        assertThat(adminClaims).isPresent();
        assertThat(adminClaims.get().userId()).isEqualTo(1L);
        assertThat(adminClaims.get().username()).isEqualTo("admin");
        assertThat(adminClaims.get().role()).isEqualTo("ADMIN");
        assertThat(adminClaims.get().isAdmin()).isTrue();

        // Standard GitHub USER token
        UserEntity ghUser = new UserEntity();
        ghUser.setId(42L);
        ghUser.setUsername("octocat");
        ghUser.setDisplayName("The Octocat");
        ghUser.setAvatarUrl("https://avatars.githubusercontent.com/u/583231");
        ghUser.setRole("USER");

        AdminTokenService.TokenResult userIssued = service.issueToken(ghUser);
        Optional<AdminTokenService.TokenClaims> userClaims = service.verifyToken(userIssued.token());
        assertThat(userClaims).isPresent();
        assertThat(userClaims.get().userId()).isEqualTo(42L);
        assertThat(userClaims.get().username()).isEqualTo("octocat");
        assertThat(userClaims.get().displayName()).isEqualTo("The Octocat");
        assertThat(userClaims.get().avatarUrl()).isEqualTo("https://avatars.githubusercontent.com/u/583231");
        assertThat(userClaims.get().role()).isEqualTo("USER");
        assertThat(userClaims.get().isAdmin()).isFalse();

        // Tamper signature
        String tampered = adminIssued.token().substring(0, adminIssued.token().length() - 2) + "xx";
        assertThat(service.verifyToken(tampered)).isEmpty();
    }
}
