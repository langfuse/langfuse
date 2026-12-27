#!/usr/bin/env bash
# Install golang-migrate for ClickHouse migrations.
# A cache hit installs the restored binary and skips the download. A miss
# downloads the release tarball into MIGRATE_CACHE_DIR, which the workflow
# cache step saves at the end of the job. Both the tarball and the binary must
# match a pinned SHA-256 before anything is installed.

set -euo pipefail

readonly MIGRATE_VERSION="${GOLANG_MIGRATE_VERSION:-v4.19.1}"
readonly MIGRATE_CACHE_DIR="${HOME}/.cache/golang-migrate/${MIGRATE_VERSION}"
readonly MIGRATE_BIN="${MIGRATE_CACHE_DIR}/migrate"

# To upgrade, add the new version with the tarball hash from the release's
# sha256sum.txt and the hash of the `migrate` binary inside that tarball.
case "${MIGRATE_VERSION}" in
  v4.19.1)
    readonly TARBALL_SHA256="2ac648fbd1b127b69ab5a7b33cf96212178f71e22379fc50573630c6f4c7ce18"
    readonly BINARY_SHA256="2205d19c3f17a762d58ff63b64572c23b2d6d10f9366be4d04938a09d630df12"
    ;;
  *)
    echo "No pinned checksums for golang-migrate ${MIGRATE_VERSION}." >&2
    exit 1
    ;;
esac

verify_sha256() {
  printf '%s  %s\n' "$1" "$2" | sha256sum --check --strict
}

install_cached_binary() {
  sudo install -m 0755 "${MIGRATE_BIN}" /usr/bin/migrate
}

if [ "${MIGRATE_CACHE_HIT:-}" = "true" ] && [ -f "${MIGRATE_BIN}" ] &&
  verify_sha256 "${BINARY_SHA256}" "${MIGRATE_BIN}"; then
  install_cached_binary
  exit 0
fi

tmpdir="$(mktemp -d)"
trap 'rm -rf "${tmpdir}"' EXIT

curl --fail --location --retry 8 --retry-max-time 180 --retry-all-errors \
  --output "${tmpdir}/migrate.tar.gz" \
  "https://github.com/golang-migrate/migrate/releases/download/${MIGRATE_VERSION}/migrate.linux-amd64.tar.gz"

verify_sha256 "${TARBALL_SHA256}" "${tmpdir}/migrate.tar.gz"
tar -xzf "${tmpdir}/migrate.tar.gz" -C "${tmpdir}" migrate
verify_sha256 "${BINARY_SHA256}" "${tmpdir}/migrate"
mkdir -p "${MIGRATE_CACHE_DIR}"
install -m 0755 "${tmpdir}/migrate" "${MIGRATE_BIN}"
install_cached_binary
