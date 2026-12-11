# ==============================================================================
# Backend Multi-Stage Dockerfile (Java 21 + Spring Boot 3)
# Build context: ./backend
# ==============================================================================

FROM maven:3.9-eclipse-temurin-21-alpine AS builder
WORKDIR /workspace

# Cache Maven dependencies before copying application source
COPY pom.xml ./
RUN mvn -B dependency:go-offline || true

COPY src ./src
RUN mvn -B -DskipTests package \
    && mkdir -p /app \
    && BOOT_JAR=$(find target -maxdepth 1 -type f -name "*.jar" ! -name "*.original" ! -name "*-sources.jar" ! -name "*-javadoc.jar" | head -n 1) \
    && test -n "$BOOT_JAR" \
    && cp "$BOOT_JAR" /app/app.jar

# ------------------------------------------------------------------------------
# Runtime Stage
# ------------------------------------------------------------------------------
FROM eclipse-temurin:21-jre-alpine AS runtime
WORKDIR /app

RUN apk add --no-cache curl \
    && addgroup -S fathom \
    && adduser -S fathom -G fathom

COPY --from=builder --chown=fathom:fathom /app/app.jar /app/app.jar

USER fathom

ENV JAVA_OPTS="-Xms256m -Xmx512m"
EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=5s --start-period=40s --retries=3 \
    CMD sh -c 'curl -fsS http://127.0.0.1:8080/actuator/health >/dev/null 2>&1 || curl -fsS http://127.0.0.1:8080/api/health >/dev/null 2>&1 || nc -z 127.0.0.1 8080'

ENTRYPOINT ["sh", "-c", "exec java $JAVA_OPTS -jar /app/app.jar"]
