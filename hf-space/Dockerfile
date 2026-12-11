# ==============================================================================
# Fathom Backend — Hugging Face Spaces Multi-Stage Dockerfile
# Staged Space layout:
#   /Dockerfile           (this file)
#   /README.md            (hf-space/README.md)
#   /backend/pom.xml
#   /backend/src/...
# ==============================================================================

FROM maven:3.9-eclipse-temurin-21-alpine AS builder
WORKDIR /build

# Cache Maven dependencies before copying application source
COPY backend/pom.xml .
RUN mvn -B -q dependency:go-offline || true

COPY backend/src ./src
RUN mvn -B -DskipTests package \
    && mkdir -p /out \
    && BOOT_JAR=$(find target -maxdepth 1 -type f -name "*.jar" ! -name "*.original" ! -name "*-sources.jar" ! -name "*-javadoc.jar" | head -n 1) \
    && test -n "$BOOT_JAR" \
    && cp "$BOOT_JAR" /out/app.jar

# ------------------------------------------------------------------------------
# Runtime Stage (UID 1000 matches Hugging Face Spaces default user)
# ------------------------------------------------------------------------------
FROM eclipse-temurin:21-jre-alpine AS runtime

RUN apk add --no-cache curl \
    && addgroup -g 1000 fathom \
    && adduser -u 1000 -G fathom -D fathom

WORKDIR /app
RUN mkdir -p /app/data/snapshots

COPY --from=builder /out/app.jar /app/app.jar
RUN chown -R 1000:1000 /app

USER 1000

ENV PORT=7860
ENV JAVA_OPTS="-Xms256m -Xmx768m"
ENV FATHOM_STORAGE_LOCAL_DIR=/app/data/snapshots

EXPOSE 7860

HEALTHCHECK --interval=30s --timeout=5s --start-period=45s --retries=3 \
    CMD curl -fsS "http://127.0.0.1:${PORT:-7860}/api/health" || exit 1

ENTRYPOINT ["sh", "-c", "exec java $JAVA_OPTS -jar /app/app.jar"]
