#!/usr/bin/env bash

set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
TMP_DIR="$(mktemp -d)"
trap 'rm -rf "$TMP_DIR"' EXIT

setup_repo() {
  local bare="${TMP_DIR}/origin.git"
  local work="${TMP_DIR}/work"
  git init --bare -b main "$bare" >/dev/null 2>&1
  git clone "$bare" "$work" >/dev/null 2>&1

  (
    cd "$work"
    git config user.name "Test User"
    git config user.email "test@example.com"

    mkdir -p scripts
    mkdir -p packages/shared/prisma/migrations/20260101_init
    mkdir -p packages/shared/clickhouse/migrations/unclustered

    cp "${REPO_ROOT}/scripts/release-preflight.sh" scripts/release-preflight.sh
    cp "${REPO_ROOT}/scripts/release.sh" scripts/release.sh
    chmod +x scripts/release-preflight.sh scripts/release.sh

    printf '{\n  "name": "langfuse",\n  "version": "4.88.0"\n}\n' > package.json
    printf '%s\n' '-- init' > packages/shared/prisma/migrations/20260101_init/migration.sql
    printf '%s\n' '-- init' > packages/shared/clickhouse/migrations/unclustered/0001_init.up.sql

    git add -A
    git commit -m "chore: initial" >/dev/null
    git push -u origin main >/dev/null 2>&1
    git push origin main:refs/heads/production >/dev/null 2>&1
  )

  echo "$work"
}

WORK_DIR="$(setup_repo)"
GH_LOG="${TMP_DIR}/gh.log"
OPEN_LOG="${TMP_DIR}/open.log"
STUB_BIN="${TMP_DIR}/bin"
mkdir -p "$STUB_BIN"

cat > "${STUB_BIN}/gh" <<EOF
#!/usr/bin/env bash
if [[ "\$1" == "auth" && "\$2" == "status" ]]; then
  exit 0
fi
if [[ "\$1" == "run" && "\$2" == "list" ]]; then
  exit 0
fi
printf '%s\n' "\$*" >> "${GH_LOG}"
printf 'https://github.com/langfuse/langfuse/actions/runs/123456789\n'
EOF
chmod +x "${STUB_BIN}/gh"

cat > "${STUB_BIN}/uname" <<'EOF'
#!/usr/bin/env bash
printf 'Darwin\n'
EOF
chmod +x "${STUB_BIN}/uname"

cat > "${STUB_BIN}/open" <<EOF
#!/usr/bin/env bash
printf '%s\n' "\$1" >> "${OPEN_LOG}"
EOF
chmod +x "${STUB_BIN}/open"

# 1. Clean repo (no unpromoted migrations): dispatches cut-release.yml with expected_sha, prints run URL + approval reminder, and opens browser
(
  cd "$WORK_DIR"
  head_sha="$(git rev-parse HEAD)"
  out="$(PATH="${STUB_BIN}:${PATH}" bash ./scripts/release.sh minor --dry-run)"
  recorded="$(cat "$GH_LOG")"
  expected="workflow run cut-release.yml --ref main -f version=minor -f expected_sha=${head_sha} -f confirm_migrations=none -f dry_run=true"
  if [[ "$recorded" != "$expected" ]]; then
    echo "FAIL: unexpected gh args:"
    echo "  got:      $recorded"
    echo "  expected: $expected"
    exit 1
  fi
  if [[ "$out" != *"https://github.com/langfuse/langfuse/actions/runs/123456789"* ]]; then
    echo "FAIL: expected dispatched run URL in output, got: $out"
    exit 1
  fi
  if [[ "$out" != *"🚨 Request approval from another maintainer"* ]]; then
    echo "FAIL: expected maintainer approval prompt in output, got: $out"
    exit 1
  fi
  opened="$(cat "$OPEN_LOG")"
  if [[ "$opened" != "https://github.com/langfuse/langfuse/actions/runs/123456789" ]]; then
    echo "FAIL: expected browser opener to receive run URL, got: $opened"
    exit 1
  fi
)

# 2. Unpromoted Prisma migration: non-interactive CI check requires 'applied' and interactive release.sh passes it
(
  cd "$WORK_DIR"
  mkdir -p packages/shared/prisma/migrations/20261127_new_table
  printf '%s\n' '-- new' > packages/shared/prisma/migrations/20261127_new_table/migration.sql
  git add -A
  git commit -m "feat: add migration" >/dev/null
  git push origin main >/dev/null 2>&1

  if bash -c 'source ./scripts/release-preflight.sh && fetch_production_branch && verify_migrations_confirmed_non_interactive ""' >/dev/null 2>&1; then
    echo "FAIL: expected verify_migrations_confirmed_non_interactive to reject empty confirmation"
    exit 1
  fi

  bash -c 'source ./scripts/release-preflight.sh && fetch_production_branch && verify_migrations_confirmed_non_interactive "applied"' >/dev/null

  : > "$GH_LOG"
  head_sha="$(git rev-parse HEAD)"
  printf 'applied\n' | PATH="${STUB_BIN}:${PATH}" bash ./scripts/release.sh patch >/dev/null
  recorded="$(cat "$GH_LOG")"
  expected="workflow run cut-release.yml --ref main -f version=patch -f expected_sha=${head_sha} -f confirm_migrations=applied -f dry_run=false"
  if [[ "$recorded" != "$expected" ]]; then
    echo "FAIL: unexpected gh args with confirmed migration:"
    echo "  got:      $recorded"
    echo "  expected: $expected"
    exit 1
  fi
)

# 3. Uncommitted tracked changes must be rejected before preflight
(
  cd "$WORK_DIR"
  git push origin main:refs/heads/production >/dev/null 2>&1
  printf '{\n  "name": "langfuse",\n  "version": "4.99.0"\n}\n' > package.json
  out="$(PATH="${STUB_BIN}:${PATH}" bash ./scripts/release.sh patch --dry-run 2>&1 || true)"
  if [[ "$out" != *"Working tree has uncommitted changes"* ]]; then
    echo "FAIL: expected dirty working tree error, got: $out"
    exit 1
  fi
  git checkout -- package.json
)

# 4. Major bump requires explicit 'yes' confirmation
(
  cd "$WORK_DIR"
  git push origin main:refs/heads/production >/dev/null 2>&1
  : > "$GH_LOG"
  out="$(printf 'no\n' | PATH="${STUB_BIN}:${PATH}" bash ./scripts/release.sh major --dry-run 2>&1 || true)"
  if [[ "$out" != *"🚨 Are you sure you want to release a new MAJOR version"* || "$out" != *"Major release cancelled"* ]]; then
    echo "FAIL: expected major confirmation cancel error, got: $out"
    exit 1
  fi
  if [[ -s "$GH_LOG" ]]; then
    echo "FAIL: expected gh not to run when major release is cancelled, got: $(cat "$GH_LOG")"
    exit 1
  fi

  head_sha="$(git rev-parse HEAD)"
  printf 'yes\n' | PATH="${STUB_BIN}:${PATH}" bash ./scripts/release.sh major --dry-run >/dev/null
  recorded="$(cat "$GH_LOG")"
  expected="workflow run cut-release.yml --ref main -f version=major -f expected_sha=${head_sha} -f confirm_migrations=none -f dry_run=true"
  if [[ "$recorded" != "$expected" ]]; then
    echo "FAIL: unexpected gh args for confirmed major bump:"
    echo "  got:      $recorded"
    echo "  expected: $expected"
    exit 1
  fi
)

# 5. Advancing main after preflight is allowed for non-migration commits, blocked if a new Prisma/ClickHouse migration lands or base ref is not an ancestor
(
  cd "$WORK_DIR"
  git push origin main:refs/heads/production >/dev/null 2>&1
  preflight_sha="$(git rev-parse HEAD)"

  printf 'doc update\n' > README.md
  git add README.md
  git commit -m "docs: advance main without migration" >/dev/null
  git push origin main >/dev/null 2>&1

  bash -c 'source ./scripts/release-preflight.sh && verify_no_new_migrations_since_ref "$1" HEAD' _ "$preflight_sha" >/dev/null

  mid_sha="$(git rev-parse HEAD)"
  mkdir -p packages/shared/prisma/migrations/20261201_after_preflight
  printf '%s\n' '-- prisma migration' > packages/shared/prisma/migrations/20261201_after_preflight/migration.sql
  git add -A
  git commit -m "feat: add prisma migration after preflight" >/dev/null
  git push origin main >/dev/null 2>&1

  if bash -c 'source ./scripts/release-preflight.sh && verify_no_new_migrations_since_ref "$1" HEAD' _ "$mid_sha" >/dev/null 2>&1; then
    echo "FAIL: expected verify_no_new_migrations_since_ref to reject new Prisma migration"
    exit 1
  fi

  after_prisma_sha="$(git rev-parse HEAD)"
  printf '%s\n' '-- clickhouse migration' > packages/shared/clickhouse/migrations/unclustered/0002_after_preflight.up.sql
  git add -A
  git commit -m "feat: add clickhouse migration after preflight" >/dev/null
  git push origin main >/dev/null 2>&1

  if bash -c 'source ./scripts/release-preflight.sh && verify_no_new_migrations_since_ref "$1" HEAD' _ "$after_prisma_sha" >/dev/null 2>&1; then
    echo "FAIL: expected verify_no_new_migrations_since_ref to reject new ClickHouse migration"
    exit 1
  fi

  after_ch_add_sha="$(git rev-parse HEAD)"
  printf '%s\n' '-- modified clickhouse migration' >> packages/shared/clickhouse/migrations/unclustered/0002_after_preflight.up.sql
  git add -A
  git commit -m "fix: modify clickhouse migration after preflight" >/dev/null
  git push origin main >/dev/null 2>&1

  if bash -c 'source ./scripts/release-preflight.sh && verify_no_new_migrations_since_ref "$1" HEAD' _ "$after_ch_add_sha" >/dev/null 2>&1; then
    echo "FAIL: expected verify_no_new_migrations_since_ref to reject modified ClickHouse migration"
    exit 1
  fi

  if bash -c 'source ./scripts/release-preflight.sh && verify_no_new_migrations_since_ref "0000000000000000000000000000000000000000" HEAD' >/dev/null 2>&1; then
    echo "FAIL: expected verify_no_new_migrations_since_ref to reject unknown/non-ancestor base ref"
    exit 1
  fi
)

echo "PASS: release-preflight.sh and release.sh checks passed"
