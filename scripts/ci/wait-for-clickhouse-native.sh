#!/usr/bin/env bash
# Waits until ClickHouse answers a query over its native protocol (:9000).
# The compose healthcheck only pings HTTP :8123, but `ch:up` migrates over the
# native port, which can still drop connections right after the container
# reports healthy.
#
# Usage, from the repository root after `docker compose up --wait`:
#   wait-for-clickhouse-native.sh <docker compose args selecting the project>
# for example `wait-for-clickhouse-native.sh -f docker-compose.dev.yml`.
# Reads CLICKHOUSE_USER and CLICKHOUSE_PASSWORD from the root `.env`.

set -euo pipefail

set -a
# shellcheck disable=SC1091
. ./.env
set +a

readonly TIMEOUT_SECONDS="${CLICKHOUSE_NATIVE_WAIT_SECONDS:-60}"
deadline=$((SECONDS + TIMEOUT_SECONDS))

until docker compose "$@" exec -T clickhouse clickhouse client \
  --user "${CLICKHOUSE_USER}" --password "${CLICKHOUSE_PASSWORD}" \
  --query "SELECT 1" > /dev/null 2>&1; do
  if [ "$SECONDS" -ge "$deadline" ]; then
    echo "ClickHouse did not accept native-protocol queries within ${TIMEOUT_SECONDS}s"
    docker compose "$@" exec -T clickhouse clickhouse client \
      --user "${CLICKHOUSE_USER}" --password "${CLICKHOUSE_PASSWORD}" \
      --query "SELECT 1" || true
    exit 1
  fi
  sleep 1
done
echo "ClickHouse accepts native-protocol queries."
