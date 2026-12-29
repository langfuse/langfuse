# FIPS 140-3 base: UBI 9 with the nodejs:26 module-stream RPM.
# The RPM Node dynamically links the system
# libcrypto.so.3, so node:crypto routes through RHEL's CMVP-validated OpenSSL
# FIPS provider (/usr/lib64/ossl-modules/fips.so). Upstream node images
# statically bundle their own non-validated OpenSSL and bypass the platform
# module entirely.
# The defaults are Red Hat's public UBI9 images, so the build needs no
# credentials. Iron Bank serves the same content from an authenticated registry
# with DoD provenance and scan attestations. Release builds opt in by overriding
# both args after `docker login registry1.dso.mil` (free P1 account plus a CLI
# secret):
#   --build-arg BASE_IMAGE=registry1.dso.mil/ironbank/redhat/ubi/ubi9:9.9
#   --build-arg MICRO_BASE_IMAGE=registry1.dso.mil/ironbank/redhat/ubi/ubi9-micro:9.9
ARG BASE_IMAGE=registry.access.redhat.com/ubi9/ubi:9.9
ARG MICRO_BASE_IMAGE=registry.access.redhat.com/ubi9/ubi-micro:9.9
# Red Hat's nodejs:26 RPMs rebuilt with backported Node security fixes
# (scripts/docker/nodejs-rpm/README.md). install-nodejs.sh uses them only while
# they are newer than the repos' nodejs, and test-node-security-fixes.js fails
# the build if the installed Node lacks any of the fixes.
ARG NODEJS_RPM_IMAGE=ghcr.io/langfuse/langfuse-nodejs-rpm:26.15.0-1.lf1-c7d0430196b4@sha256:958b8332e8691bbc145ceba86fc50424f911ee4490743581f7e898fb370fe947
FROM ${NODEJS_RPM_IMAGE} AS nodejs-rpm

FROM --platform=${TARGETPLATFORM:-linux/amd64} ${BASE_IMAGE} AS base

# nodejs:26 and openssl (incl. the FIPS provider) come from the freely
# redistributable UBI repos, so no RHEL entitlement is required.
# nodejs-full-i18n is required: the RPM Node is a small-ICU build and V8
# segfaults in Intl.Segmenter (used e.g. by the prisma CLI's output
# formatting) without the full ICU data.
COPY scripts/docker/nodejs-rpm/install-nodejs.sh scripts/docker/nodejs-rpm/test-node-security-fixes.js /opt/nodejs-rpm/
RUN --mount=type=bind,from=nodejs-rpm,source=/rpms,target=/tmp/nodejs-rpms \
    dnf -y upgrade && \
    bash /opt/nodejs-rpm/install-nodejs.sh /tmp/nodejs-rpms \
    nodejs nodejs-libs npm nodejs-full-i18n openssl-fips-provider openssl-fips-provider-so && \
    dnf clean all && \
    node /opt/nodejs-rpm/test-node-security-fixes.js

FROM --platform=${TARGETPLATFORM:-linux/amd64} base AS build-base
# Pin turbo to avoid nondeterministic prune output from future patch releases.
# Node 26 does not bundle Corepack; install pinned build tools with npm.
RUN npm install -g turbo@2.11.14 pnpm@12.23.0
# Pass --build-arg NODE_USE_ENV_PROXY=1 when building behind a proxy.
ARG NODE_USE_ENV_PROXY

# Runtime rootfs assembled with dnf --installroot and layered onto ubi9-micro:
# the final image carries no package manager, python, or curl. It holds only
# the packages listed below plus their deps, with an intact rpmdb for scanners.
FROM --platform=${TARGETPLATFORM:-linux/amd64} base AS rpm-installer

ARG TARGETARCH
ARG UID=1001
ARG GID=1001

# nodejs-full-i18n is required: the RPM Node is a small-ICU build and V8
# segfaults in Intl.Segmenter (used e.g. by the prisma CLI's output
# formatting) without the full ICU data. sed is used by entrypoint.sh.
# wget keeps exec-style container health checks working (e.g. `wget --spider
# http://127.0.0.1:<port>/...` in ECS task definitions); it links GnuTLS,
# which follows the host's FIPS mode like OpenSSL does.
RUN --mount=type=bind,from=nodejs-rpm,source=/rpms,target=/tmp/nodejs-rpms \
    NODEJS_INSTALLROOT=/mnt/rootfs bash /opt/nodejs-rpm/install-nodejs.sh /tmp/nodejs-rpms \
    nodejs nodejs-libs npm nodejs-full-i18n openssl-fips-provider openssl-fips-provider-so \
    bash coreutils-single sed \
    tzdata ca-certificates crypto-policies wget && \
    test "$(rpm --root /mnt/rootfs -q nodejs nodejs-full-i18n)" = "$(rpm -q nodejs nodejs-full-i18n)" && \
    dnf --installroot /mnt/rootfs clean all && \
    rm -rf /mnt/rootfs/var/cache /mnt/rootfs/var/log/dnf*

# Keep the runtime rootfs free of npm if a Node RPM pulls it in.
RUN if rpm --root /mnt/rootfs -q npm >/dev/null 2>&1; then \
    rpm --root /mnt/rootfs -e --nodeps npm; \
    fi

# Post-quantum TLS key exchange. RHEL's DEFAULT and FIPS crypto policies leave
# out the hybrid ML-KEM groups, so Node and Prisma (both on the system OpenSSL)
# would only offer classical key exchange. The PQ subpolicy lists
# X25519MLKEM768, SecP256r1MLKEM768 and SecP384r1MLKEM1024 first and keeps the
# classical groups as fallback. Clients send key shares for X25519MLKEM768 and
# X25519 (P-256 under FIPS), so servers without ML-KEM need no extra round
# trip. The runtime image has no python, so update-crypto-policies from this
# stage writes the rootfs policy through base_dir; the version check keeps the
# generated configs in step with the rootfs crypto-policies package.
#
# The FIPS:PQ policy for OpenSSL ships as an opt-in config instead of being
# activated system-wide, so installs without FIPS mode keep the default TLS
# policy. entrypoint.sh points OPENSSL_CONF at it when
# LANGFUSE_REQUIRE_FIPS=true; deployments that override the entrypoint set
# OPENSSL_CONF=/etc/pki/tls/openssl-fips.cnf themselves. The FIPS provider
# itself loads only when the host kernel runs in FIPS mode; with
# LANGFUSE_REQUIRE_FIPS=true, startup fails unless it is active and an
# enterprise license is configured.
#
# openssl-classic.cnf and openssl-fips-classic.cnf apply the stock DEFAULT and
# FIPS policies without the PQ groups. They are the opt-out for networks whose
# TLS-inspecting middleboxes reject a ClientHello split across packets: set
# OPENSSL_CONF to one of them.
# Keep in sync with worker/Dockerfile.
RUN test "$(rpm --root /mnt/rootfs -q crypto-policies)" = "$(rpm -q crypto-policies)" && \
    cp -a /mnt/rootfs/etc/crypto-policies /tmp/fips-pq && \
    base_dir=/tmp/fips-pq update-crypto-policies --no-reload --set FIPS:PQ && \
    install -D -m 0644 /tmp/fips-pq/back-ends/opensslcnf.config \
    /mnt/rootfs/etc/crypto-policies/fips-pq/opensslcnf.config && \
    rm -rf /tmp/fips-pq && \
    base_dir=/mnt/rootfs/etc/crypto-policies update-crypto-policies --no-reload --set DEFAULT:PQ && \
    grep -q '^Groups = .*X25519MLKEM768' /mnt/rootfs/etc/crypto-policies/back-ends/opensslcnf.config && \
    grep -q '^Groups = .*SecP256r1MLKEM768' /mnt/rootfs/etc/crypto-policies/fips-pq/opensslcnf.config && \
    sed 's#/etc/crypto-policies/back-ends/opensslcnf.config#/etc/crypto-policies/fips-pq/opensslcnf.config#' \
    /mnt/rootfs/etc/pki/tls/openssl.cnf > /mnt/rootfs/etc/pki/tls/openssl-fips.cnf && \
    sed 's#/etc/crypto-policies/back-ends/opensslcnf.config#/usr/share/crypto-policies/DEFAULT/opensslcnf.txt#' \
    /mnt/rootfs/etc/pki/tls/openssl.cnf > /mnt/rootfs/etc/pki/tls/openssl-classic.cnf && \
    sed 's#/etc/crypto-policies/back-ends/opensslcnf.config#/usr/share/crypto-policies/FIPS/opensslcnf.txt#' \
    /mnt/rootfs/etc/pki/tls/openssl.cnf > /mnt/rootfs/etc/pki/tls/openssl-fips-classic.cnf && \
    grep -q '/etc/crypto-policies/fips-pq/opensslcnf.config' /mnt/rootfs/etc/pki/tls/openssl-fips.cnf && \
    grep -q '/usr/share/crypto-policies/DEFAULT/opensslcnf.txt' /mnt/rootfs/etc/pki/tls/openssl-classic.cnf && \
    grep -q '/usr/share/crypto-policies/FIPS/opensslcnf.txt' /mnt/rootfs/etc/pki/tls/openssl-fips-classic.cnf && \
    test -f /mnt/rootfs/usr/share/crypto-policies/DEFAULT/opensslcnf.txt && \
    test -f /mnt/rootfs/usr/share/crypto-policies/FIPS/opensslcnf.txt

# Both images ship the same pinned upstream dumb-init binaries as PID 1.
RUN --mount=type=bind,source=scripts/docker/dumb-init,target=/tmp/dumb-init \
    cd /tmp/dumb-init && sha256sum --check SHA256SUMS && \
    install -m 0755 "dumb-init-${TARGETARCH:-amd64}" /mnt/rootfs/usr/bin/dumb-init && \
    install -d /mnt/rootfs/usr/share/licenses/dumb-init && \
    install -m 0644 LICENSE-* /mnt/rootfs/usr/share/licenses/dumb-init/

# The UBI EULA requires every image derived from UBI to include it unmodified.
# The magic-byte check rejects an HTML error page served in its place.
# Keep in sync with worker/Dockerfile and ai-gateway/Dockerfile.
RUN mkdir -p /mnt/rootfs/usr/share/licenses/redhat-ubi && \
    curl -fsSL --retry 5 --retry-all-errors -o /mnt/rootfs/usr/share/licenses/redhat-ubi/EULA_Red_Hat_Universal_Base_Image_English_20190422.pdf \
    https://www.redhat.com/licenses/EULA_Red_Hat_Universal_Base_Image_English_20190422.pdf && \
    head -c 5 /mnt/rootfs/usr/share/licenses/redhat-ubi/EULA_Red_Hat_Universal_Base_Image_English_20190422.pdf | grep -qx '%PDF-'

# Bake the non-root user into the rootfs (micro has no shadow-utils).
RUN echo "nodejs:x:${GID}:" >> /mnt/rootfs/etc/group && \
    echo "nextjs:x:${UID}:${GID}::/home/nextjs:/sbin/nologin" >> /mnt/rootfs/etc/passwd

FROM --platform=${TARGETPLATFORM:-linux/amd64} ${MICRO_BASE_IMAGE} AS runtime-base
COPY --from=rpm-installer /mnt/rootfs /
# Verify provider activation with the packaged FIPS policy.
RUN OPENSSL_FORCE_FIPS_MODE=1 OPENSSL_CONF=/etc/pki/tls/openssl-fips.cnf node -e ' \
    const assert = require("node:assert/strict"); \
    const crypto = require("node:crypto"); \
    assert.equal(crypto.getFips(), 1, "FIPS provider not active"); \
    assert.throws(() => crypto.createHash("md5"), { code: "ERR_OSSL_EVP_UNSUPPORTED" });'

# prisma CLI + optional dd-trace are npm-installed here and copied into the
# package-manager-less runtime image.
FROM --platform=${TARGETPLATFORM:-linux/amd64} build-base AS web-tools
COPY scripts/docker/prune-node-modules.sh /usr/local/bin/prune-node-modules
# entrypoint.sh only runs `prisma db execute` and `prisma migrate deploy`, which
# need neither the client generator nor Studio. Keep @prisma/engines intact:
# the CLI re-downloads any missing engine at startup, which fails as non-root
# and without network access.
RUN npm install -g --prefix /opt/prisma-cli --no-package-lock --no-save prisma@6.19.3 && \
    rm -rf /opt/prisma-cli/lib/node_modules/prisma/prisma-client \
    /opt/prisma-cli/lib/node_modules/prisma/build/public && \
    prune-node-modules /opt/prisma-cli/lib/node_modules
# Signs the RDS IAM token that entrypoint.sh hands to the prisma CLI when
# DATABASE_AUTH_MODE=aws-iam (packages/shared/scripts/rds-iam-url.mjs).
RUN npm install --prefix /opt/rds-iam --no-package-lock --no-save @aws-sdk/rds-signer@3.1074.0 && \
    prune-node-modules /opt/rds-iam/node_modules
ARG NEXT_PUBLIC_LANGFUSE_CLOUD_REGION
RUN mkdir -p /opt/dd/node_modules && \
    if [ -n "$NEXT_PUBLIC_LANGFUSE_CLOUD_REGION" ]; then \
    cd /opt/dd && npm install --no-package-lock --no-save dd-trace@5.131.1; \
    fi && \
    prune-node-modules /opt/dd/node_modules

FROM --platform=${BUILDPLATFORM} golang:1.26 AS migrate-builder
ARG TARGETOS
ARG TARGETARCH
ENV CGO_ENABLED=0 \
    GOBIN=/out \
    GOOS=${TARGETOS} \
    GOARCH=${TARGETARCH}
# Build against the validated Go Cryptographic Module snapshot (Go >= 1.24) so
# the migrate CLI's ClickHouse TLS uses FIPS-approved crypto; GOFIPS140 also
# defaults GODEBUG=fips140=on at runtime.
ENV GOFIPS140=v1.0.0
# Build only the ClickHouse migrate CLI Langfuse uses at runtime.
# compile this ourselves instead of downloading the upstream release
# because prebuilt bins bundle many unused drivers and thus inherit CVEs
# eg.: https://github.com/golang-migrate/migrate/issues/1357
RUN /usr/local/go/bin/go install -trimpath -tags 'clickhouse' -ldflags='-s -w' \
    github.com/golang-migrate/migrate/v4/cmd/migrate@v4.19.1
# The migrate CLI cannot send a ClickHouse access token. Migrations with
# CLICKHOUSE_AUTH_MODE=jwt run through this wrapper around the same driver.
# Its unit tests run here, for the build platform, because no CI job has a Go
# toolchain.
COPY packages/shared/clickhouse/jwt-migrate /src/clickhouse-jwt-migrate
RUN cd /src/clickhouse-jwt-migrate && \
    GOOS= GOARCH= /usr/local/go/bin/go test ./... && \
    /usr/local/go/bin/go build -trimpath -ldflags='-s -w' -o /out/clickhouse-jwt-migrate .

FROM --platform=${TARGETPLATFORM:-linux/amd64} build-base AS pruner

WORKDIR /app

COPY . .
RUN turbo prune web --docker

FROM --platform=${TARGETPLATFORM:-linux/amd64} build-base AS builder

WORKDIR /app

# First install the dependencies (as they change less often)
COPY --from=pruner /app/out/pnpm-lock.yaml ./pnpm-lock.yaml
COPY --from=pruner /app/out/pnpm-workspace.yaml ./pnpm-workspace.yaml
COPY --from=pruner /app/out/json/ .

RUN pnpm install --frozen-lockfile

# pnpm can verify dependencies before each `pnpm run`, so every command
# spawned by turbo re-checks node_modules via file mtimes. Cached install
# layers make those mtimes look stale, and the concurrent auto-installs race
# in the hoisting step (ENOENT unlink in node_modules/.pnpm/node_modules).
# The frozen-lockfile install above is authoritative; skip the check.
ENV pnpm_config_verify_deps_before_run=false

ENV DOCKER_BUILD 1
ENV NEXT_MANUAL_SIG_HANDLE true

# Allows the CI docker build smoke test to skip the Next.js type check that
# the lint job already runs (`pnpm run typecheck`). Release builds do not set
# this and still fail on TypeScript errors.
ARG NEXT_IGNORE_BUILD_ERRORS
ENV NEXT_IGNORE_BUILD_ERRORS=$NEXT_IGNORE_BUILD_ERRORS

# pass public variables in build step
ARG NEXT_PUBLIC_LANGFUSE_CLOUD_REGION
ENV NEXT_PUBLIC_LANGFUSE_CLOUD_REGION=$NEXT_PUBLIC_LANGFUSE_CLOUD_REGION
ARG NEXT_PUBLIC_DEMO_ORG_ID
ENV NEXT_PUBLIC_DEMO_ORG_ID=$NEXT_PUBLIC_DEMO_ORG_ID
ARG NEXT_PUBLIC_DEMO_PROJECT_ID
ENV NEXT_PUBLIC_DEMO_PROJECT_ID=$NEXT_PUBLIC_DEMO_PROJECT_ID
ARG NEXT_PUBLIC_SIGN_UP_DISABLED
ENV NEXT_PUBLIC_SIGN_UP_DISABLED=$NEXT_PUBLIC_SIGN_UP_DISABLED
ARG NEXT_PUBLIC_TURNSTILE_SITE_KEY
ENV NEXT_PUBLIC_TURNSTILE_SITE_KEY=$NEXT_PUBLIC_TURNSTILE_SITE_KEY
ARG NEXT_PUBLIC_PREVIEW_PR_URL
ENV NEXT_PUBLIC_PREVIEW_PR_URL=$NEXT_PUBLIC_PREVIEW_PR_URL
ARG NEXT_PUBLIC_PREVIEW_PR_AUTHOR
ENV NEXT_PUBLIC_PREVIEW_PR_AUTHOR=$NEXT_PUBLIC_PREVIEW_PR_AUTHOR
ARG NEXT_PUBLIC_PREVIEW_LAST_UPDATED
ENV NEXT_PUBLIC_PREVIEW_LAST_UPDATED=$NEXT_PUBLIC_PREVIEW_LAST_UPDATED
ARG NEXT_PUBLIC_PREVIEW_DEMO_AUTO_SIGN_IN
ENV NEXT_PUBLIC_PREVIEW_DEMO_AUTO_SIGN_IN=$NEXT_PUBLIC_PREVIEW_DEMO_AUTO_SIGN_IN
ARG NEXT_PUBLIC_POSTHOG_KEY
ENV NEXT_PUBLIC_POSTHOG_KEY=$NEXT_PUBLIC_POSTHOG_KEY
ARG NEXT_PUBLIC_POSTHOG_HOST
ENV NEXT_PUBLIC_POSTHOG_HOST=$NEXT_PUBLIC_POSTHOG_HOST
ARG NEXT_PUBLIC_LANGFUSE_TRACING_SAMPLE_RATE
ENV NEXT_PUBLIC_LANGFUSE_TRACING_SAMPLE_RATE=$NEXT_PUBLIC_LANGFUSE_TRACING_SAMPLE_RATE
ARG NEXT_PUBLIC_SENTRY_ENVIRONMENT
ENV NEXT_PUBLIC_SENTRY_ENVIRONMENT=$NEXT_PUBLIC_SENTRY_ENVIRONMENT
ARG NEXT_PUBLIC_SENTRY_DSN
ENV NEXT_PUBLIC_SENTRY_DSN=$NEXT_PUBLIC_SENTRY_DSN
ARG NEXT_PUBLIC_BASE_PATH
ENV NEXT_PUBLIC_BASE_PATH=$NEXT_PUBLIC_BASE_PATH
# Origin serving this build's /_next/static/* output. Must be a build arg: the
# bundler writes it into the client runtime's public path, so it cannot be
# changed by a runtime environment variable.
ARG NEXT_PUBLIC_ASSET_PREFIX
ENV NEXT_PUBLIC_ASSET_PREFIX=$NEXT_PUBLIC_ASSET_PREFIX

# Sentry already needs to be set on build time to upload sourcemaps
# This must not be set for OSS releases as we would share our Sentry secret.
ARG SENTRY_AUTH_TOKEN
ENV SENTRY_AUTH_TOKEN=$SENTRY_AUTH_TOKEN
ARG SENTRY_ORG
ENV SENTRY_ORG=$SENTRY_ORG
ARG SENTRY_PROJECT
ENV SENTRY_PROJECT=$SENTRY_PROJECT

# Accept build id as NEXT_PUBLIC_BUILD_ID
ARG NEXT_PUBLIC_BUILD_ID
ENV NEXT_PUBLIC_BUILD_ID=$NEXT_PUBLIC_BUILD_ID
ENV SENTRY_RELEASE=$NEXT_PUBLIC_BUILD_ID

# Copy source code of isolated subworkspace
COPY --from=pruner /app/out/full/ .

# The web tsconfig includes Vitest config, whose reporter lives outside the pruned workspace.
COPY scripts/vitest/ci-reporter.ts ./scripts/vitest/ci-reporter.ts

# Keep the documented direct golang-migrate recovery paths available in the
# production image while maintaining canonical/ as the only authored tree.
RUN set -eu; \
    node ./packages/shared/clickhouse/scripts/prepare-migrations.mjs materialize ./packages/shared/clickhouse/migrations; \
    chmod 755 ./packages/shared/clickhouse/migrations/clustered ./packages/shared/clickhouse/migrations/unclustered

# remove middleware.ts if it exists - not needed in self-hosted environments
RUN rm -f ./web/src/middleware.ts

# Next.js collects completely anonymous telemetry data about general usage.
# Learn more here: https://nextjs.org/telemetry
# Uncomment the following line in case you want to disable telemetry during the build.
ENV NEXT_TELEMETRY_DISABLED 1
ENV NEXT_MANUAL_SIG_HANDLE true
# set the CI flag to true to get CI specific logs
ENV CI true

RUN NODE_OPTIONS='--max-old-space-size-percentage=75' turbo run build --filter=web...

# Next copies .next/server/pages into the standalone output wholesale, including
# the *.nft.json build traces (~300MB) that server.js never reads.
COPY scripts/docker/prune-node-modules.sh /usr/local/bin/prune-node-modules
RUN find ./web/.next/standalone -type f -name '*.nft.json' -delete && \
    prune-node-modules ./web/.next/standalone/node_modules

# Production image, copy all the files and run next
FROM --platform=${TARGETPLATFORM:-linux/amd64} runtime-base AS runner

ARG TARGETPLATFORM
ARG BUILDPLATFORM

WORKDIR /app

ARG NEXT_PUBLIC_BUILD_ID
ENV BUILD_ID=$NEXT_PUBLIC_BUILD_ID
ARG NEXT_PUBLIC_LANGFUSE_CLOUD_REGION
ENV NEXT_PUBLIC_LANGFUSE_CLOUD_REGION=$NEXT_PUBLIC_LANGFUSE_CLOUD_REGION

ENV NODE_ENV production
# Uncomment the following line in case you want to disable telemetry during runtime.
ENV NEXT_TELEMETRY_DISABLED 1
# Needed to re-enable validation of environment variables during runtime
ENV DOCKER_BUILD 0
# Set NEXT_MANUAL_SIG_HANDLE for runtime
ENV NEXT_MANUAL_SIG_HANDLE true

# The non-root user (nextjs, uid 1001) is baked into the runtime rootfs by
# the rpm-installer stage, since micro has no shadow-utils.

# prisma CLI from the tools stage (bin/prisma symlink + lib/node_modules
# structure lands under /usr/local); the runtime image has no npm.
COPY --from=web-tools /opt/prisma-cli /usr/local

# dd-trace, npm-installed in the tools stage (node_modules is empty unless
# NEXT_PUBLIC_LANGFUSE_CLOUD_REGION was set); the standalone output copied
# below merges on top of it.
COPY --from=web-tools --chown=nextjs:nodejs /opt/dd/node_modules ./node_modules

COPY --from=migrate-builder /out/migrate /usr/bin/migrate
COPY --from=migrate-builder /out/clickhouse-jwt-migrate /usr/bin/clickhouse-jwt-migrate

COPY --from=builder --chown=nextjs:nodejs /app/web/next.config.mjs .
COPY --from=builder --chown=nextjs:nodejs /app/web/package.json .

# Automatically leverage output traces to reduce image size
# https://nextjs.org/docs/advanced-features/output-file-tracing
COPY --from=builder --chown=nextjs:nodejs /app/web/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/web/.next/static ./web/.next/static
COPY --from=builder --chown=nextjs:nodejs /app/web/public ./web/public

COPY --from=builder --chown=nextjs:nodejs /app/packages/shared/prisma ./packages/shared/prisma
COPY --from=builder --chown=nextjs:nodejs /app/packages/shared/clickhouse ./packages/shared/clickhouse

COPY --chown=nextjs:nodejs ./web/entrypoint.sh ./web/entrypoint.sh
COPY --chown=nextjs:nodejs ./packages/shared/scripts/cleanup.sql ./packages/shared/scripts/cleanup.sql
COPY --chown=nextjs:nodejs ./packages/shared/scripts/rds-iam-url.mjs ./packages/shared/scripts/rds-iam-url.mjs
COPY --from=web-tools --chown=nextjs:nodejs /opt/rds-iam/node_modules ./packages/shared/scripts/node_modules
RUN chmod +x ./web/entrypoint.sh

# Numeric USER (uid of nextjs) so runAsNonRoot checks and Iron Bank hardening
# validation can verify the user without resolving names.
ARG UID=1001
USER ${UID}

# Default port to 3000
ENV PORT 3000
# Next.js standalone server reads its keep-alive timeout from the environment.
ENV KEEP_ALIVE_TIMEOUT 110000

# Docker ENTRYPOINT (dumb-init) is covered by semantic versioning, not the entrypoint.sh itself
# Reasoning: ENTRYPOINT is overridden by some self-hosted deployments, thus changing this is breaking
ENTRYPOINT ["dumb-init", "--", "./web/entrypoint.sh"]

# startup command - use dd-trace if NEXT_PUBLIC_LANGFUSE_CLOUD_REGION is configured
CMD if [ -n "$NEXT_PUBLIC_LANGFUSE_CLOUD_REGION" ]; then \
    exec node --import dd-trace/initialize.mjs ./web/server.js; \
    else \
    exec node ./web/server.js; \
    fi
