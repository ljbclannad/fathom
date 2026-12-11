package dev.fathom.service.github;

import java.net.URI;
import java.util.Locale;
import java.util.Optional;
import java.util.Set;

/**
 * Normalizes URLs and extracts canonical GitHub repository coordinates (owner/repo).
 */
public final class GitHubUrlCanonicalizer {

    private static final Set<String> NON_REPO_ROOTS = Set.of(
            "topics", "explore", "marketplace", "settings", "notifications",
            "issues", "pulls", "search", "orgs", "sponsors", "features", "pricing", "login", "signup"
    );

    private GitHubUrlCanonicalizer() {
    }

    public static String canonicalizeUrl(String rawUrl) {
        if (rawUrl == null || rawUrl.isBlank()) {
            throw new IllegalArgumentException("URL must not be blank");
        }
        String trimmed = rawUrl.trim();
        if (!trimmed.startsWith("http://") && !trimmed.startsWith("https://")) {
            trimmed = "https://" + trimmed;
        }
        try {
            URI uri = URI.create(trimmed);
            String host = uri.getHost();
            if (host == null || host.isBlank()) {
                return trimmed;
            }
            String lowerHost = host.toLowerCase(Locale.ROOT);
            if (lowerHost.equals("www.github.com") || lowerHost.equals("github.com")) {
                Optional<RepoRef> repoRef = extractRepoRef(trimmed);
                if (repoRef.isPresent()) {
                    // Keep release tag URLs distinct, collapse repo root/tree/blob variants if root
                    String path = uri.getPath() == null ? "" : uri.getPath();
                    if (path.contains("/releases/tag/")) {
                        return "https://github.com" + stripTrailingSlash(path);
                    }
                    return repoRef.get().canonicalRepoUrl();
                }
            }

            String scheme = "http".equalsIgnoreCase(uri.getScheme()) ? "http" : "https";
            String path = uri.getPath() == null ? "" : stripTrailingSlash(uri.getPath());
            String query = stripTrackingParams(uri.getQuery());
            StringBuilder sb = new StringBuilder();
            sb.append(scheme).append("://").append(lowerHost);
            if (uri.getPort() > 0 && uri.getPort() != 80 && uri.getPort() != 443) {
                sb.append(":").append(uri.getPort());
            }
            sb.append(path);
            if (query != null && !query.isBlank()) {
                sb.append("?").append(query);
            }
            return sb.toString();
        } catch (Exception e) {
            return stripTrailingSlash(trimmed);
        }
    }

    public static Optional<RepoRef> extractRepoRef(String rawUrl) {
        if (rawUrl == null || rawUrl.isBlank()) {
            return Optional.empty();
        }
        String trimmed = rawUrl.trim();
        if (!trimmed.startsWith("http://") && !trimmed.startsWith("https://")) {
            if (trimmed.matches("^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$")) {
                String[] parts = trimmed.split("/");
                return Optional.of(new RepoRef(parts[0], stripGitSuffix(parts[1])));
            }
            trimmed = "https://" + trimmed;
        }
        try {
            URI uri = URI.create(trimmed);
            String host = uri.getHost();
            if (host == null) {
                return Optional.empty();
            }
            String lowerHost = host.toLowerCase(Locale.ROOT);
            if (!lowerHost.equals("github.com") && !lowerHost.equals("www.github.com")) {
                return Optional.empty();
            }
            String path = uri.getPath();
            if (path == null || path.isBlank()) {
                return Optional.empty();
            }
            String[] segments = path.replaceAll("^/+", "").split("/");
            if (segments.length < 2) {
                return Optional.empty();
            }
            String owner = segments[0].trim();
            String repo = stripGitSuffix(segments[1].trim());
            if (owner.isEmpty() || repo.isEmpty() || NON_REPO_ROOTS.contains(owner.toLowerCase(Locale.ROOT))) {
                return Optional.empty();
            }
            return Optional.of(new RepoRef(owner, repo));
        } catch (Exception e) {
            return Optional.empty();
        }
    }

    private static String stripGitSuffix(String repo) {
        if (repo.endsWith(".git")) {
            return repo.substring(0, repo.length() - 4);
        }
        return repo;
    }

    private static String stripTrailingSlash(String s) {
        if (s == null || s.length() <= 1) {
            return s == null ? "" : s;
        }
        int end = s.length();
        while (end > 1 && s.charAt(end - 1) == '/') {
            end--;
        }
        return s.substring(0, end);
    }

    private static String stripTrackingParams(String query) {
        if (query == null || query.isBlank()) {
            return null;
        }
        StringBuilder sb = new StringBuilder();
        for (String param : query.split("&")) {
            String key = param.contains("=") ? param.substring(0, param.indexOf('=')) : param;
            String lower = key.toLowerCase(Locale.ROOT);
            if (lower.startsWith("utm_") || lower.equals("ref") || lower.equals("fbclid") || lower.equals("gclid")) {
                continue;
            }
            if (!sb.isEmpty()) {
                sb.append("&");
            }
            sb.append(param);
        }
        return sb.toString();
    }

    public record RepoRef(String owner, String repo) {
        public String fullName() {
            return owner + "/" + repo;
        }

        public String canonicalRepoUrl() {
            return "https://github.com/" + owner + "/" + repo;
        }
    }
}
