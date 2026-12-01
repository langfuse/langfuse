#!/usr/bin/env bash
# Compares a database migrated with `prisma migrate deploy` against
# packages/shared/prisma/schema.prisma, so a schema change without a matching
# migration (or a migration the schema does not reflect) is reported.
#
# Drift is reported as a GitHub warning annotation rather than a failure:
# exit 0 on no drift or drift, non-zero only when the diff itself errors.
# The workflow prints this script's log in a later step, which is where the
# `::warning` command takes effect.
#
# Run from the repository root after the migrations. Reads DIRECT_URL from
# the root `.env`.

set -euo pipefail

# `pnpm exec` folds every non-zero exit into 1, so keep prisma's own exit
# code (0 no diff, 2 diff, 1 error) in a file.
rm -f /tmp/prisma-drift.exit
pnpm --filter=@langfuse/shared exec dotenv -e ../../.env -- sh -c \
  'prisma migrate diff --from-url "$DIRECT_URL" --to-schema-datamodel prisma/schema.prisma --exit-code; echo $? > /tmp/prisma-drift.exit' \
  > /tmp/prisma-drift.txt 2>&1 || true
status="$(cat /tmp/prisma-drift.exit 2>/dev/null || echo 1)"

case "$status" in
  0)
    echo "schema.prisma matches the migrations."
    ;;
  2)
    echo "::warning title=Prisma schema drift::schema.prisma and packages/shared/prisma/migrations disagree. Add a migration or update the schema; the diff from the migrated database to schema.prisma follows."
    cat /tmp/prisma-drift.txt
    ;;
  *)
    cat /tmp/prisma-drift.txt
    echo "prisma migrate diff failed with exit code $status"
    exit "$status"
    ;;
esac
