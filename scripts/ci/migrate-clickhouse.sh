#!/usr/bin/env bash
# Runs the ClickHouse migrations (`ch:up`) once ClickHouse answers queries over
# its native protocol (:9000), and retries them once on `bad connection`.
# The compose healthcheck only pings HTTP :8123, but `ch:up` migrates over the
# native port, which can still drop connections right after the container
# reports healthy.
#
# Usage, from the repository root after `docker compose up --wait`:
#   migrate-clickhouse.sh <docker compose args selecting the project>
# for example `migrate-clickhouse.sh -f docker-compose.dev.yml`.
# Reads CLICKHOUSE_USER and CLICKHOUSE_PASSWORD from the root `.env`.

set -euo pipefail

set -a
# shellcheck disable=SC1091
. ./.env
set +a

readonly TIMEOUT_SECONDS="${CLICKHOUSE_NATIVE_WAIT_SECONDS:-60}"

native_query() {
  docker compose "$@" exec -T clickhouse clickhouse client \
    --user "${CLICKHOUSE_USER}" --password "${CLICKHOUSE_PASSWORD}" \
    --query "SELECT 1"
}

wait_for_native_port() {
  local deadline=$((SECONDS + TIMEOUT_SECONDS))
  until native_query "$@" > /dev/null 2>&1; do
    if [ "$SECONDS" -ge "$deadline" ]; then
      echo "ClickHouse did not accept native-protocol queries within ${TIMEOUT_SECONDS}s"
      native_query "$@" || true
      exit 1
    fi
    sleep 1
  done
  echo "ClickHouse accepts native-protocol queries."
}

wait_for_native_port "$@"

log="$(mktemp)"
if pnpm --filter=shared run ch:up 2>&1 | tee "$log"; then
  exit 0
fi
if ! grep -q "bad connection" "$log"; then
  exit 1
fi
echo "ch:up failed with 'bad connection'; retrying once."
sleep 2
wait_for_native_port "$@"
pnpm --filter=shared run ch:up
