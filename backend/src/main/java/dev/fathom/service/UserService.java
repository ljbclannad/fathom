package dev.fathom.service;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import dev.fathom.config.FathomProperties;
import dev.fathom.entity.UserEntity;
import dev.fathom.mapper.UserMapper;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.stereotype.Service;

import java.time.OffsetDateTime;
import java.util.Optional;

@Service
public class UserService {

    public static final String LOCAL_ADMIN_USERNAME = "admin";
    public static final String ROLE_ADMIN = "ADMIN";
    public static final String ROLE_USER = "USER";

    private final UserMapper userMapper;
    private final FathomProperties properties;

    public UserService(UserMapper userMapper, FathomProperties properties) {
        this.userMapper = userMapper;
        this.properties = properties;
    }

    public Optional<UserEntity> findById(Long id) {
        if (id == null) {
            return Optional.empty();
        }
        return Optional.ofNullable(userMapper.selectById(id));
    }

    public Optional<UserEntity> findByUsername(String username) {
        if (username == null || username.isBlank()) {
            return Optional.empty();
        }
        return Optional.ofNullable(userMapper.selectOne(
                new LambdaQueryWrapper<UserEntity>().eq(UserEntity::getUsername, username.trim())
        ));
    }

    public UserEntity ensureLocalAdminUser() {
        UserEntity existing = userMapper.selectOne(
                new LambdaQueryWrapper<UserEntity>().eq(UserEntity::getUsername, LOCAL_ADMIN_USERNAME)
        );
        if (existing != null) {
            return existing;
        }
        OffsetDateTime now = OffsetDateTime.now();
        UserEntity created = new UserEntity();
        created.setUsername(LOCAL_ADMIN_USERNAME);
        created.setDisplayName("Admin");
        created.setRole(ROLE_ADMIN);
        created.setCreatedAt(now);
        created.setUpdatedAt(now);
        try {
            userMapper.insert(created);
            return created;
        } catch (DuplicateKeyException e) {
            return userMapper.selectOne(
                    new LambdaQueryWrapper<UserEntity>().eq(UserEntity::getUsername, LOCAL_ADMIN_USERNAME)
            );
        }
    }

    public String resolveRoleForGitHubLogin(String login) {
        return properties.getAuth().getGithub().isAdminLogin(login) ? ROLE_ADMIN : ROLE_USER;
    }

    public UserEntity upsertGitHubUser(String githubId, String login, String name, String avatarUrl) {
        if (githubId == null || githubId.isBlank()) {
            throw new IllegalArgumentException("GitHub user id is required");
        }
        if (login == null || login.isBlank()) {
            throw new IllegalArgumentException("GitHub login is required");
        }
        String trimmedGithubId = githubId.trim();
        String trimmedLogin = login.trim();
        String displayName = (name != null && !name.isBlank()) ? name.trim() : trimmedLogin;
        String resolvedRole = resolveRoleForGitHubLogin(trimmedLogin);
        OffsetDateTime now = OffsetDateTime.now();

        UserEntity existing = userMapper.selectOne(
                new LambdaQueryWrapper<UserEntity>().eq(UserEntity::getGithubId, trimmedGithubId)
        );
        if (existing != null) {
            // Preserve unique username constraint if another account owns trimmedLogin
            if (!trimmedLogin.equals(existing.getUsername())) {
                UserEntity conflict = userMapper.selectOne(
                        new LambdaQueryWrapper<UserEntity>().eq(UserEntity::getUsername, trimmedLogin)
                );
                if (conflict == null || conflict.getId().equals(existing.getId())) {
                    existing.setUsername(trimmedLogin);
                }
            }
            existing.setDisplayName(displayName);
            existing.setAvatarUrl(avatarUrl);
            existing.setRole(resolvedRole);
            existing.setUpdatedAt(now);
            userMapper.updateById(existing);
            return existing;
        }

        String candidateUsername = trimmedLogin;
        UserEntity byUsername = userMapper.selectOne(
                new LambdaQueryWrapper<UserEntity>().eq(UserEntity::getUsername, candidateUsername)
        );
        if (byUsername != null) {
            candidateUsername = trimmedLogin + "-" + trimmedGithubId;
        }

        UserEntity created = new UserEntity();
        created.setGithubId(trimmedGithubId);
        created.setUsername(candidateUsername);
        created.setDisplayName(displayName);
        created.setAvatarUrl(avatarUrl);
        created.setRole(resolvedRole);
        created.setCreatedAt(now);
        created.setUpdatedAt(now);
        userMapper.insert(created);
        return created;
    }
}
