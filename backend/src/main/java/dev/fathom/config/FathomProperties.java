package dev.fathom.config;

import org.springframework.boot.context.properties.ConfigurationProperties;

import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;

@ConfigurationProperties(prefix = "fathom")
public class FathomProperties {

    private boolean seedDemo = true;
    private String analysisLanguage = "zh-CN";
    private Auth auth = new Auth();
    private Llm llm = new Llm();
    private Github github = new Github();
    private Scheduler scheduler = new Scheduler();
    private Digest digest = new Digest();
    private Storage storage = new Storage();
    private R2 r2 = new R2();
    private Cors cors = new Cors();

    public boolean isSeedDemo() {
        return seedDemo;
    }

    public void setSeedDemo(boolean seedDemo) {
        this.seedDemo = seedDemo;
    }

    public String getAnalysisLanguage() {
        return (analysisLanguage == null || analysisLanguage.isBlank()) ? "zh-CN" : analysisLanguage.trim();
    }

    public void setAnalysisLanguage(String analysisLanguage) {
        this.analysisLanguage = (analysisLanguage == null || analysisLanguage.isBlank()) ? "zh-CN" : analysisLanguage.trim();
    }

    public boolean isChineseAnalysisLanguage() {
        return getAnalysisLanguage().toLowerCase(Locale.ROOT).startsWith("zh");
    }

    public boolean isEnglishAnalysisLanguage() {
        return getAnalysisLanguage().toLowerCase(Locale.ROOT).startsWith("en");
    }

    public Auth getAuth() {
        return auth;
    }

    public void setAuth(Auth auth) {
        this.auth = auth;
    }

    public Llm getLlm() {
        return llm;
    }

    public void setLlm(Llm llm) {
        this.llm = llm;
    }

    public Github getGithub() {
        return github;
    }

    public void setGithub(Github github) {
        this.github = github;
    }

    public Scheduler getScheduler() {
        return scheduler;
    }

    public void setScheduler(Scheduler scheduler) {
        this.scheduler = scheduler;
    }

    public Digest getDigest() {
        return digest;
    }

    public void setDigest(Digest digest) {
        this.digest = digest;
    }

    public Storage getStorage() {
        return storage;
    }

    public void setStorage(Storage storage) {
        this.storage = storage;
    }

    public R2 getR2() {
        return r2;
    }

    public void setR2(R2 r2) {
        this.r2 = r2;
    }

    public Cors getCors() {
        return cors;
    }

    public void setCors(Cors cors) {
        this.cors = cors;
    }

    public static class Auth {
        private String adminPassword = "fathom-admin";
        private String jwtSecret = "fathom-dev-secret-change-in-production-32bytes!";
        private long tokenTtlHours = 168;
        private String frontendBaseUrl = "http://localhost:3000";
        private GithubOAuth github = new GithubOAuth();

        public String getAdminPassword() {
            return adminPassword;
        }

        public void setAdminPassword(String adminPassword) {
            this.adminPassword = adminPassword;
        }

        public String getJwtSecret() {
            return jwtSecret;
        }

        public void setJwtSecret(String jwtSecret) {
            this.jwtSecret = jwtSecret;
        }

        public long getTokenTtlHours() {
            return tokenTtlHours;
        }

        public void setTokenTtlHours(long tokenTtlHours) {
            this.tokenTtlHours = tokenTtlHours;
        }

        public String getFrontendBaseUrl() {
            return frontendBaseUrl;
        }

        public void setFrontendBaseUrl(String frontendBaseUrl) {
            this.frontendBaseUrl = frontendBaseUrl;
        }

        public GithubOAuth getGithub() {
            return github;
        }

        public void setGithub(GithubOAuth github) {
            this.github = github;
        }

        public static class GithubOAuth {
            private String clientId = "";
            private String clientSecret = "";
            private String callbackUrl = "http://localhost:3000/api/auth/github/callback";
            private String adminLogins = "";

            public String getClientId() {
                return clientId;
            }

            public void setClientId(String clientId) {
                this.clientId = clientId;
            }

            public String getClientSecret() {
                return clientSecret;
            }

            public void setClientSecret(String clientSecret) {
                this.clientSecret = clientSecret;
            }

            public String getCallbackUrl() {
                return callbackUrl;
            }

            public void setCallbackUrl(String callbackUrl) {
                this.callbackUrl = callbackUrl;
            }

            public String getAdminLogins() {
                return adminLogins;
            }

            public void setAdminLogins(String adminLogins) {
                this.adminLogins = adminLogins;
            }

            public boolean isConfigured() {
                return clientId != null && !clientId.isBlank()
                        && clientSecret != null && !clientSecret.isBlank();
            }

            public Set<String> getAdminLoginSet() {
                Set<String> logins = new LinkedHashSet<>();
                if (adminLogins != null) {
                    for (String login : adminLogins.split(",")) {
                        String trimmed = login.trim().toLowerCase(Locale.ROOT);
                        if (!trimmed.isEmpty()) {
                            logins.add(trimmed);
                        }
                    }
                }
                return logins;
            }

            public boolean isAdminLogin(String login) {
                if (login == null || login.isBlank()) {
                    return false;
                }
                return getAdminLoginSet().contains(login.trim().toLowerCase(Locale.ROOT));
            }
        }
    }

    public static class Llm {
        private String baseUrl = "https://api.openai.com/v1";
        private String apiKey = "";
        private String model = "gpt-4o-mini";
        private int timeoutSeconds = 45;

        public String getBaseUrl() {
            return baseUrl;
        }

        public void setBaseUrl(String baseUrl) {
            this.baseUrl = baseUrl;
        }

        public String getApiKey() {
            return apiKey;
        }

        public void setApiKey(String apiKey) {
            this.apiKey = apiKey;
        }

        public String getModel() {
            return model;
        }

        public void setModel(String model) {
            this.model = model;
        }

        public int getTimeoutSeconds() {
            return timeoutSeconds;
        }

        public void setTimeoutSeconds(int timeoutSeconds) {
            this.timeoutSeconds = timeoutSeconds;
        }

        public boolean isConfigured() {
            return apiKey != null && !apiKey.isBlank();
        }
    }

    public static class Github {
        private String token = "";
        private String apiBaseUrl = "https://api.github.com";

        public String getToken() {
            return token;
        }

        public void setToken(String token) {
            this.token = token;
        }

        public String getApiBaseUrl() {
            return apiBaseUrl;
        }

        public void setApiBaseUrl(String apiBaseUrl) {
            this.apiBaseUrl = apiBaseUrl;
        }
    }

    public static class Scheduler {
        private boolean enabled = true;
        private String cron = "0 */30 * * * *";
        private String cleanupCron = "0 0 3 * * *";

        public boolean isEnabled() {
            return enabled;
        }

        public void setEnabled(boolean enabled) {
            this.enabled = enabled;
        }

        public String getCron() {
            return cron;
        }

        public void setCron(String cron) {
            this.cron = cron;
        }

        public String getCleanupCron() {
            return cleanupCron;
        }

        public void setCleanupCron(String cleanupCron) {
            this.cleanupCron = cleanupCron;
        }
    }

    public static class Digest {
        private boolean enabled = false;
        private String cron = "0 0 8 * * *";
        private int hours = 24;
        private boolean autoPush = true;

        public boolean isEnabled() {
            return enabled;
        }

        public void setEnabled(boolean enabled) {
            this.enabled = enabled;
        }

        public String getCron() {
            return cron;
        }

        public void setCron(String cron) {
            this.cron = cron;
        }

        public int getHours() {
            return hours;
        }

        public void setHours(int hours) {
            this.hours = hours;
        }

        public boolean isAutoPush() {
            return autoPush;
        }

        public void setAutoPush(boolean autoPush) {
            this.autoPush = autoPush;
        }
    }

    public static class Storage {
        private String localDir = "./data/snapshots";

        public String getLocalDir() {
            return localDir;
        }

        public void setLocalDir(String localDir) {
            this.localDir = localDir;
        }
    }

    public static class R2 {
        private boolean enabled = false;
        private String endpoint = "";
        private String bucket = "fathom-snapshots";
        private String accessKey = "";
        private String secretKey = "";

        public boolean isEnabled() {
            return enabled;
        }

        public void setEnabled(boolean enabled) {
            this.enabled = enabled;
        }

        public String getEndpoint() {
            return endpoint;
        }

        public void setEndpoint(String endpoint) {
            this.endpoint = endpoint;
        }

        public String getBucket() {
            return bucket;
        }

        public void setBucket(String bucket) {
            this.bucket = bucket;
        }

        public String getAccessKey() {
            return accessKey;
        }

        public void setAccessKey(String accessKey) {
            this.accessKey = accessKey;
        }

        public String getSecretKey() {
            return secretKey;
        }

        public void setSecretKey(String secretKey) {
            this.secretKey = secretKey;
        }
    }

    public static class Cors {
        private String allowedOrigins = "http://localhost:5173,http://localhost:3000,http://localhost:8080";

        public String getAllowedOrigins() {
            return allowedOrigins;
        }

        public void setAllowedOrigins(String allowedOrigins) {
            this.allowedOrigins = allowedOrigins;
        }

        public List<String> getAllowedOriginList() {
            List<String> origins = new ArrayList<>();
            if (allowedOrigins != null) {
                for (String origin : allowedOrigins.split(",")) {
                    String trimmed = origin.trim();
                    if (!trimmed.isEmpty()) {
                        origins.add(trimmed);
                    }
                }
            }
            return origins;
        }
    }
}
