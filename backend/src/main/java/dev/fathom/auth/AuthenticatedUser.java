package dev.fathom.auth;

import dev.fathom.dto.ApiDtos.UserProfileDto;
import dev.fathom.entity.UserEntity;

public record AuthenticatedUser(
        Long id,
        String username,
        String displayName,
        String avatarUrl,
        String role
) {
    public boolean isAdmin() {
        return "ADMIN".equalsIgnoreCase(role);
    }

    public UserProfileDto toProfileDto() {
        return new UserProfileDto(id, username, displayName, avatarUrl, role);
    }

    public static AuthenticatedUser from(UserEntity entity) {
        if (entity == null) {
            return null;
        }
        return new AuthenticatedUser(
                entity.getId(),
                entity.getUsername(),
                entity.getDisplayName(),
                entity.getAvatarUrl(),
                entity.getRole() != null ? entity.getRole() : "USER"
        );
    }
}
