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
# formatting) without the full ICU data.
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

# fontconfig and google-droid-sans-fonts give sharp/librsvg sans-serif glyphs
# when rasterizing report chart and table SVGs to PNG for Slack notifications.
RUN dnf -y --installroot /mnt/rootfs --releasever 9 \
    --setopt=reposdir=/etc/yum.repos.d \
    --setopt=module_platform_id=platform:el9 \
    --setopt=install_weak_deps=0 --setopt=tsflags=nodocs \
    --disableexcludes=all \
    install fontconfig google-droid-sans-fonts && \
    dnf --installroot /mnt/rootfs clean all && \
    rm -rf /mnt/rootfs/var/cache /mnt/rootfs/var/log/dnf*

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
# Keep in sync with web/Dockerfile.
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
# Keep in sync with web/Dockerfile and ai-gateway/Dockerfile.
RUN mkdir -p /mnt/rootfs/usr/share/licenses/redhat-ubi && \
    curl -fsSL --retry 5 --retry-all-errors -o /mnt/rootfs/usr/share/licenses/redhat-ubi/EULA_Red_Hat_Universal_Base_Image_English_20190422.pdf \
    https://www.redhat.com/licenses/EULA_Red_Hat_Universal_Base_Image_English_20190422.pdf && \
    head -c 5 /mnt/rootfs/usr/share/licenses/redhat-ubi/EULA_Red_Hat_Universal_Base_Image_English_20190422.pdf | grep -qx '%PDF-'

# Bake the non-root user into the rootfs (micro has no shadow-utils).
RUN echo "expressjs:x:${GID}:" >> /mnt/rootfs/etc/group && \
    echo "expressjs:x:${UID}:${GID}::/home/expressjs:/sbin/nologin" >> /mnt/rootfs/etc/passwd

FROM --platform=${TARGETPLATFORM:-linux/amd64} ${MICRO_BASE_IMAGE} AS runtime-base
COPY --from=rpm-installer /mnt/rootfs /
# Verify provider activation with the packaged FIPS policy.
RUN OPENSSL_FORCE_FIPS_MODE=1 OPENSSL_CONF=/etc/pki/tls/openssl-fips.cnf node -e ' \
    const assert = require("node:assert/strict"); \
    const crypto = require("node:crypto"); \
    assert.equal(crypto.getFips(), 1, "FIPS provider not active"); \
    assert.throws(() => crypto.createHash("md5"), { code: "ERR_OSSL_EVP_UNSUPPORTED" });'

FROM --platform=${TARGETPLATFORM:-linux/amd64} build-base AS pruner

WORKDIR /app

COPY . .
RUN turbo prune worker --docker

# UBI build toolchain: RPM Node, pnpm, turbo, gcc and Rust. CI's tests-fips job
# also runs the web and worker test suites on this stage with the OpenSSL FIPS
# provider forced on (scripts/ci/fips-tests.sh).
FROM --platform=${TARGETPLATFORM:-linux/amd64} build-base AS toolchain

ARG TARGETARCH

# @langfuse/native is a Rust addon (napi-rs) compiled by `turbo run build` for
# the glibc (`*-unknown-linux-gnu`) target, linked against UBI9's glibc so it
# loads in the runtime image. gcc provides the linker; tar and gzip unpack the
# pinned toolchain.
RUN dnf -y install --setopt=install_weak_deps=0 gcc tar gzip && \
    dnf clean all

# Pinned standalone Rust installer, the exact channel from
# packages/native/rust-toolchain.toml (bump the two together), checksum-verified
# like the dumb-init binary above. Only rustc, cargo and the target's std are
# needed to build; clippy and rustfmt run outside Docker.
RUN set -eux; \
    case "${TARGETARCH:-amd64}" in \
    amd64) triple=x86_64-unknown-linux-gnu; toolchain_sha256=aa30409afa67bd1ada244cefd82c7980e6a65bc113bb978e934b2413c75e3900 ;; \
    arm64) triple=aarch64-unknown-linux-gnu; toolchain_sha256=5fbb4282403046d52a4672765c6761a809bf9f33e699b17e6eb7a93ab7770cc3 ;; \
    *) echo "unsupported TARGETARCH: ${TARGETARCH}" >&2; exit 1 ;; \
    esac; \
    curl -fsSL -o /tmp/rust.tar.gz "https://static.rust-lang.org/dist/rust-1.98.0-${triple}.tar.gz"; \
    echo "${toolchain_sha256}  /tmp/rust.tar.gz" | sha256sum -c -; \
    tar -xzf /tmp/rust.tar.gz -C /tmp; \
    /tmp/rust-1.98.0-${triple}/install.sh --prefix=/usr/local \
    --components=rustc,cargo,rust-std-${triple}; \
    rm -rf /tmp/rust.tar.gz /tmp/rust-1.98.0-${triple}

# These tools are needed to ship the addon, not to exercise it in FIPS mode.
FROM --platform=${TARGETPLATFORM:-linux/amd64} toolchain AS audit-tools

# cargo-about renders the third-party license notices for the native addon's
# Rust dependencies. cargo-auditable embeds the addon's resolved dependency
# list in the .node binary so image scanners (Trivy, Grype, Docker Scout) can
# match its Rust crates against advisories. Both build from crates.io at pinned
# versions with their own lockfiles; keep the versions in sync with
# ai-gateway/Dockerfile. `napi build` spawns $CARGO instead of cargo when it is
# set, so the build step points it at a wrapper that runs `cargo auditable`.
RUN cargo install --locked --root /usr/local --features cli cargo-about@0.9.2 && \
    cargo install --locked --root /usr/local cargo-auditable@0.7.7 && \
    rm -rf "${CARGO_HOME:-$HOME/.cargo}/registry" && \
    printf '#!/bin/sh\nexec /usr/local/bin/cargo auditable "$@"\n' > /usr/local/bin/cargo-auditable-shim && \
    chmod 0755 /usr/local/bin/cargo-auditable-shim

FROM --platform=${TARGETPLATFORM:-linux/amd64} toolchain AS builder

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

# pass public variables in build step
ARG NEXT_PUBLIC_LANGFUSE_CLOUD_REGION
ARG NEXT_PUBLIC_DEMO_ORG_ID
ARG NEXT_PUBLIC_DEMO_PROJECT_ID
ARG NEXT_PUBLIC_POSTHOG_KEY
ARG NEXT_PUBLIC_POSTHOG_HOST

# Copy source code of isolated subworkspace
COPY --from=pruner /app/out/full/ .

# Only the audited build needs these binaries; the dependency install above can
# run while audit-tools compiles them.
COPY --from=audit-tools /usr/local/bin/cargo-about /usr/local/bin/cargo-auditable /usr/local/bin/cargo-auditable-shim /usr/local/bin/
RUN CARGO=/usr/local/bin/cargo-auditable-shim turbo run build --filter=worker...

# Runs after the build so `cargo fetch` adds the sources the build skipped (dev
# and other-target dependencies) that cargo metadata still reads; `generate`
# then reads licenses only from local crate sources and fails on any dependency
# whose license packages/native/about.toml does not accept.
RUN cd packages/native && \
    mkdir -p /usr/share/licenses/langfuse-native && \
    cargo fetch --locked && \
    cargo about generate --frozen --fail about.hbs \
    -o /usr/share/licenses/langfuse-native/THIRD_PARTY_LICENSES.txt

FROM --platform=${TARGETPLATFORM:-linux/amd64} builder AS prod-deps

# previously we copied the --from=builder /app . (includes full node_modules etc)
# we only need the prod + generated prisma client plus .prisma artifacts
# pnpm deploy materializes linked workspace packages into the standalone artifact.
COPY scripts/docker/prune-node-modules.sh /usr/local/bin/prune-node-modules
RUN pnpm --filter worker deploy --prod /prod/worker && \
    builder_prisma_client_dir="$(find /app/node_modules/.pnpm -path '*/node_modules/@prisma/client' -type d | head -n 1)" && \
    deployed_prisma_client_dir="$(find /prod/worker/node_modules/.pnpm -path '*/node_modules/@prisma/client' -type d | head -n 1)" && \
    builder_prisma_runtime_dir="$(dirname "$(dirname "$builder_prisma_client_dir")")/.prisma" && \
    deployed_prisma_runtime_dir="$(dirname "$(dirname "$deployed_prisma_client_dir")")/.prisma" && \
    rm -rf "$deployed_prisma_client_dir" "$deployed_prisma_runtime_dir" && \
    cp -R "$builder_prisma_client_dir" "$deployed_prisma_client_dir" && \
    cp -R "$builder_prisma_runtime_dir" "$deployed_prisma_runtime_dir" && \
    prune-node-modules /prod/worker/node_modules

# Next.js with its SWC compiler and the Prisma CLI with its engines add ~400MB
# and are never loaded by the worker. They used to arrive through next-auth in
# @langfuse/shared and the optional prisma peer of @prisma/client.
RUN if ls /prod/worker/node_modules/.pnpm | grep -E '^(next|prisma|@prisma\+engines)@'; then \
    echo "worker deploy output contains Next.js or the Prisma CLI (see 'pnpm --filter worker why <pkg> --prod')" >&2; \
    exit 1; \
    fi

FROM --platform=${TARGETPLATFORM:-linux/amd64} runtime-base AS runner

ARG TARGETPLATFORM
ARG BUILDPLATFORM

WORKDIR /app

ARG NEXT_PUBLIC_BUILD_ID
ENV BUILD_ID=$NEXT_PUBLIC_BUILD_ID

ENV NODE_ENV production
ENV DOCKER_BUILD 0

# The non-root user (expressjs, uid 1001) is baked into the runtime rootfs by
# the rpm-installer stage, since micro has no shadow-utils.

# Copy only production worker payload instead of full builder workspace (just /prod/worker not entire /app)
COPY --from=prod-deps --chown=expressjs:expressjs /prod/worker ./worker
COPY --from=builder /usr/share/licenses/langfuse-native /usr/share/licenses/langfuse-native
RUN chmod +x ./worker/entrypoint.sh
# Numeric USER (uid of expressjs) so runAsNonRoot checks and Iron Bank
# hardening validation can verify the user without resolving names.
ARG UID=1001
USER ${UID}

EXPOSE 3030
ENV PORT=3030

# Docker ENTRYPOINT (dumb-init) is covered by semantic versioning, not the entrypoint.sh itself
# Reasoning: ENTRYPOINT is overridden by some self-hosted deployments, thus changing this is breaking
ENTRYPOINT ["dumb-init", "--", "./worker/entrypoint.sh"]

# startup command
CMD ["node", "worker/dist/index.js"]
