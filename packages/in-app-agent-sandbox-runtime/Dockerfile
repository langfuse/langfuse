# 26.15.1 fixes CVE-2026-143945. The digest is the multi-arch index, so amd64
# e2e builds and the arm64 MicroVM image resolve the same manifest.
FROM node:26.15.1-alpine@sha256:5f34ae846dc28d3666d2929d94301a3cf79ca946c36f467525ee869dfb171e33

# GNU coreutils, findutils, and sed replace the matching BusyBox applets so
# agent commands behave like on a standard GNU/Linux system.
RUN apk add --no-cache bash coreutils findutils jq python3 ripgrep sed
# The entire runtime runs as a single unprivileged user. Lambda MicroVMs set
# `no new privileges`, which prevents `sudo`-based user switching at runtime.
RUN addgroup -S sandbox-server && adduser -S sandbox-server -G sandbox-server

WORKDIR /app

COPY package.json ./package.json
RUN node -e 'const fs = require("node:fs"); const pkg = JSON.parse(fs.readFileSync("package.json", "utf8")); fs.writeFileSync("package.json", JSON.stringify({ name: pkg.name, private: true, type: pkg.type, dependencies: pkg.dependencies }, null, 2));' \
  && npm install --omit=dev

COPY dist ./dist

# Keep `/app` immutable to the runtime user. `/workspace` stays sticky-writable,
# and `/workspace/tool_calls` is recreated from prior tool outputs before each
# tool invocation.
RUN chown -R root:root /app \
  && mkdir -p /workspace \
  && chown sandbox-server:sandbox-server /workspace \
  && chmod 1777 /workspace \
  && mkdir -p /workspace/tool_calls \
  && chown -R sandbox-server:sandbox-server /workspace/tool_calls

EXPOSE 5000

USER sandbox-server

CMD ["node", "/app/dist/server.js"]
