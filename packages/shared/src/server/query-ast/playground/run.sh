#!/usr/bin/env bash
# Compile and run ./query.ts. Output: ./out/query.sql and ./out/rows.json.
# Needs the local dev stack (ClickHouse on localhost:8123) and seeded data.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
cd "$here/../../../../"
mkdir -p "$here/out"
pnpm run test playground.test "$@" | grep -E "Tests |FAIL|Error" || true
echo
cat "$here/out/query.sql"
echo
head -c 2000 "$here/out/rows.json"
echo
