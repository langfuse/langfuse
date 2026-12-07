# Benchmark runner: Node, pinned Claude Code and Codex CLIs, and this package.
# Agents authenticate with ANTHROPIC_API_KEY / OPENAI_API_KEY passed at run time.
FROM node:24-bookworm-slim

ARG CLAUDE_CODE_VERSION=2.1.335
ARG CODEX_VERSION=0.170.0

RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates git \
  && rm -rf /var/lib/apt/lists/* \
  && npm install -g "@anthropic-ai/claude-code@${CLAUDE_CODE_VERSION}" "@openai/codex@${CODEX_VERSION}" \
  && npm cache clean --force

WORKDIR /app
COPY package.json ./
# The package is a pnpm workspace member; outside the workspace only its
# runtime dependencies are needed, so dev dependencies (workspace:*) are dropped.
RUN node -e 'const fs=require("fs");const p=JSON.parse(fs.readFileSync("package.json","utf8"));delete p.devDependencies;fs.writeFileSync("package.json",JSON.stringify(p,null,2))' \
  && npm install --omit=dev --no-audit --no-fund
COPY bin ./bin
COPY src ./src
COPY experiments ./experiments
COPY stack ./stack

RUN mkdir -p /state && chown node:node /state
USER node
ENV MCP_BENCH_IN_CONTAINER=1 MCP_BENCH_HOME=/state
ENTRYPOINT ["node", "--import", "tsx", "/app/src/cli.ts"]
