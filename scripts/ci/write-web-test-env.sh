#!/usr/bin/env bash
# Writes the env file the web server tests run with: a dev env example plus
# the test overrides. Used by the tests-web and tests-fips CI jobs.

set -euo pipefail

readonly SOURCE="${1:?usage: write-web-test-env.sh <env example> <output>}"
readonly OUTPUT="${2:?usage: write-web-test-env.sh <env example> <output>}"

# The started web server and worker and every Vitest worker each open Prisma
# pools on this one database. Unbounded, a pool grows to 2 x CPUs + 1 and
# keeps its idle connections, so on a 16-vCPU runner the total crossed the
# dev Postgres limit ("too many clients already"). Keep this limit times the
# number of Prisma clients (up to two per Vitest worker, plus the web server's
# and the worker's) below max_connections in docker-compose.dev*.yml.
readonly PRISMA_CONNECTION_LIMIT=5

database_url="$(sed -n 's/^DATABASE_URL="\{0,1\}\([^"]*\)"\{0,1\}$/\1/p' "$SOURCE")"
if [ -z "$database_url" ]; then
  echo "write-web-test-env.sh: no DATABASE_URL in $SOURCE" >&2
  exit 1
fi
if [[ "$database_url" == *"?"* ]]; then
  database_url="${database_url}&connection_limit=${PRISMA_CONNECTION_LIMIT}"
else
  database_url="${database_url}?connection_limit=${PRISMA_CONNECTION_LIMIT}"
fi

{
  grep -v -e '^LANGFUSE_S3_BATCH_EXPORT_ENABLED=' -e '^NEXT_PUBLIC_LANGFUSE_RUN_NEXT_INIT=' -e '^DATABASE_URL=' "$SOURCE"
  echo "DATABASE_URL=\"${database_url}\""
  echo "LANGFUSE_INGESTION_QUEUE_DELAY_MS=1"
  echo "LANGFUSE_CACHE_PROMPT_ENABLED=false"
  echo "LANGFUSE_INGESTION_CLICKHOUSE_WRITE_INTERVAL_MS=1"
  echo "LANGFUSE_TRACE_DELETE_DELAY_MS=1"
  echo "LANGFUSE_TRACE_DELETE_CONCURRENCY=100"
  echo "ADMIN_API_KEY=admin-api-key"
  echo "LANGFUSE_EE_LICENSE_KEY=langfuse_ee_test"
  echo "LANGFUSE_SKIP_EVALUATOR_MODEL_CALL_VALIDATION=true"
  echo "LANGFUSE_ENABLE_SCORES_V3_API=true"
  # The started worker shares the test database, and its relay would delete
  # staged audit rows that server tests read back.
  echo "LANGFUSE_AUDIT_LOG_RELAY_ENABLED=false"
} > "$OUTPUT"
