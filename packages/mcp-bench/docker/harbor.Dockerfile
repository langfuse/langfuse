# Harbor and the Langfuse plugin, so benchmarks run without installing Harbor
# on the host. The CLI runs it with the Docker socket mounted and this package
# at its host path, because Harbor starts the trial containers on the host's
# Docker and bind-mounts trial directories by path.
FROM docker:29-cli AS docker-cli

FROM ghcr.io/astral-sh/uv:python3.13-bookworm-slim

ARG HARBOR_VERSION=0.28.0
ARG LANGFUSE_PLUGIN_REF=310eb49f806fb5701fdcc833bb30d5d6f9902cd8

RUN apt-get update \
  && apt-get install -y --no-install-recommends git ca-certificates \
  && rm -rf /var/lib/apt/lists/*

COPY --from=docker-cli /usr/local/bin/docker /usr/local/bin/docker
COPY --from=docker-cli /usr/local/libexec/docker/cli-plugins/docker-compose /usr/local/libexec/docker/cli-plugins/docker-compose
COPY --from=docker-cli /usr/local/libexec/docker/cli-plugins/docker-buildx /usr/local/libexec/docker/cli-plugins/docker-buildx

ENV UV_TOOL_DIR=/opt/uv-tools UV_TOOL_BIN_DIR=/usr/local/bin PYTHONWARNINGS=ignore::SyntaxWarning
RUN uv tool install "harbor==${HARBOR_VERSION}" \
  --with "harbor-langfuse @ git+https://github.com/langfuse/harbor-observability-plugin@${LANGFUSE_PLUGIN_REF}" \
  && harbor plugins list

# The CLI runs it as the host user (src/bench/harbor.ts); HOME is writable.
RUN useradd --create-home --uid 1000 harbor
ENV HOME=/tmp
USER harbor
ENTRYPOINT ["harbor"]
