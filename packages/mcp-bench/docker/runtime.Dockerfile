# mcp-bench runtime: Node and this package. Base image of the verifier;
# agents run in their own container.
# Built by `bench` as mcp-bench/runtime:local.
FROM node:24-bookworm-slim

RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY package.json ./
# The package is a pnpm workspace member; outside the workspace only its
# runtime dependencies are needed, so dev dependencies (workspace:*) are dropped.
RUN node -e 'const fs=require("fs");const p=JSON.parse(fs.readFileSync("package.json","utf8"));delete p.devDependencies;fs.writeFileSync("package.json",JSON.stringify(p,null,2))' \
  && npm install --omit=dev --no-audit --no-fund
COPY src ./src
COPY experiments ./experiments

USER node
# Harbor and compose give each container its own command.
CMD ["node", "--import", "tsx", "/app/src/container.ts"]
