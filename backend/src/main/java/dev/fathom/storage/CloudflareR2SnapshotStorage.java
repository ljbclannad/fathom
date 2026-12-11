package dev.fathom.storage;

import dev.fathom.config.FathomProperties;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.stereotype.Service;
import software.amazon.awssdk.auth.credentials.AwsBasicCredentials;
import software.amazon.awssdk.auth.credentials.StaticCredentialsProvider;
import software.amazon.awssdk.core.ResponseBytes;
import software.amazon.awssdk.core.sync.RequestBody;
import software.amazon.awssdk.regions.Region;
import software.amazon.awssdk.services.s3.S3Client;
import software.amazon.awssdk.services.s3.S3Configuration;
import software.amazon.awssdk.services.s3.model.GetObjectRequest;
import software.amazon.awssdk.services.s3.model.GetObjectResponse;
import software.amazon.awssdk.services.s3.model.NoSuchKeyException;
import software.amazon.awssdk.services.s3.model.PutObjectRequest;

import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.util.Optional;

@Service
@ConditionalOnProperty(name = "fathom.r2.enabled", havingValue = "true")
public class CloudflareR2SnapshotStorage implements SnapshotStorage {

    private static final Logger log = LoggerFactory.getLogger(CloudflareR2SnapshotStorage.class);
    private final S3Client s3Client;
    private final String bucket;

    public CloudflareR2SnapshotStorage(FathomProperties properties) {
        FathomProperties.R2 r2 = properties.getR2();
        if (r2.getEndpoint() == null || r2.getEndpoint().isBlank()
                || r2.getAccessKey() == null || r2.getAccessKey().isBlank()
                || r2.getSecretKey() == null || r2.getSecretKey().isBlank()) {
            throw new IllegalStateException("Cloudflare R2 is enabled (FATHOM_R2_ENABLED=true) but endpoint/credentials are incomplete.");
        }
        this.bucket = r2.getBucket();
        this.s3Client = S3Client.builder()
                .endpointOverride(URI.create(r2.getEndpoint()))
                .region(Region.of("auto"))
                .serviceConfiguration(S3Configuration.builder().pathStyleAccessEnabled(true).build())
                .credentialsProvider(StaticCredentialsProvider.create(
                        AwsBasicCredentials.create(r2.getAccessKey(), r2.getSecretKey())))
                .build();
        log.info("Initialized Cloudflare R2 SnapshotStorage for bucket '{}'", this.bucket);
    }

    @Override
    public String backendName() {
        return "cloudflare-r2";
    }

    @Override
    public String putText(String key, String content, String contentType) {
        String cleanKey = key.replace("\\", "/").replaceAll("^/+", "");
        PutObjectRequest req = PutObjectRequest.builder()
                .bucket(bucket)
                .key(cleanKey)
                .contentType(contentType != null ? contentType : "text/plain; charset=utf-8")
                .build();
        s3Client.putObject(req, RequestBody.fromString(content == null ? "" : content, StandardCharsets.UTF_8));
        return "r2://" + bucket + "/" + cleanKey;
    }

    @Override
    public Optional<String> getText(String key) {
        String cleanKey = key.replace("\\", "/").replaceAll("^/+", "");
        try {
            ResponseBytes<GetObjectResponse> bytes = s3Client.getObjectAsBytes(
                    GetObjectRequest.builder().bucket(bucket).key(cleanKey).build());
            return Optional.of(bytes.asString(StandardCharsets.UTF_8));
        } catch (NoSuchKeyException e) {
            return Optional.empty();
        } catch (Exception e) {
            log.warn("Failed to fetch key '{}' from R2: {}", cleanKey, e.getMessage());
            return Optional.empty();
        }
    }
}
