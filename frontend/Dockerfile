# ==============================================================================
# Frontend Multi-Stage Dockerfile (Node 22 + Vite -> Nginx 1.27)
# Build context: repository root `.` (so both `frontend/` and `docker/nginx.conf`
# are available during the Docker build)
# ==============================================================================

FROM node:22-alpine AS builder
WORKDIR /app

# Install dependencies first for better layer caching
COPY frontend/package*.json ./
RUN npm ci || npm install

COPY frontend/ ./

ARG VITE_API_BASE_URL=/api
ENV VITE_API_BASE_URL=${VITE_API_BASE_URL}

RUN npm run build

# ------------------------------------------------------------------------------
# Runtime Stage
# ------------------------------------------------------------------------------
FROM nginx:1.27-alpine AS runtime

COPY docker/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=builder /app/dist /usr/share/nginx/html

EXPOSE 80

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
    CMD wget -qO- http://127.0.0.1:80/ >/dev/null 2>&1 || exit 1

CMD ["nginx", "-g", "daemon off;"]
