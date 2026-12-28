#!/usr/bin/env bash

set -euo pipefail

source scripts/agents/enable-pnpm.sh

pnpm install --frozen-lockfile

# Keep generated Prisma artifacts aligned after dependency or schema updates.
pnpm run db:generate
