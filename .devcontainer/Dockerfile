# Dev container Dockerfile
FROM --platform=${BUILDPLATFORM} golang:1.24 AS migrate-builder
ARG TARGETOS
ARG TARGETARCH
ENV CGO_ENABLED=0 \
    GOBIN=/out \
    GOOS=${TARGETOS} \
    GOARCH=${TARGETARCH}
# Build only the ClickHouse migrate CLI used in this repo.
RUN /usr/local/go/bin/go install -trimpath -tags 'clickhouse' -ldflags='-s -w' \
    github.com/golang-migrate/migrate/v4/cmd/migrate@v4.19.1

FROM mcr.microsoft.com/devcontainers/universal:6-noble

# Install golang-migrate for database migrations
COPY --from=migrate-builder /out/migrate /usr/local/bin/migrate

# Install ClickHouse before switching to the development user.
RUN curl https://clickhouse.com/ | sh && ./clickhouse install

# Select Node 26 in the universal image's existing nvm installation.
USER codespace
RUN bash -c '. "$NVM_DIR/nvm.sh" && nvm install 26 && nvm alias default 26'

# Activate the repo's pinned pnpm through a Corepack release compatible with pnpm 12.
# Pass --build-arg NODE_USE_ENV_PROXY=1 when building behind a proxy.
ARG NODE_USE_ENV_PROXY
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN npm install --global corepack@0.36.0 \
    && corepack enable \
    && corepack prepare pnpm@12.23.0 --activate

# Install agent CLIs used in this repo
RUN npm install -g @anthropic-ai/claude-code @openai/codex
