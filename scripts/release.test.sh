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

  bash -c 'source ./scripts/release-preflight.sh && verify_no_release_since_ref "$1" HEAD && verify_no_new_migrations_since_ref "$1" HEAD' _ "$preflight_sha" >/dev/null

  before_bump_sha="$(git rev-parse HEAD)"
  printf '{\n  "name": "langfuse",\n  "version": "4.89.0"\n}\n' > package.json
  git add package.json
  git commit -m "chore: release v4.89.0" >/dev/null
  git push origin main >/dev/null 2>&1

  if bash -c 'source ./scripts/release-preflight.sh && verify_no_release_since_ref "$1" HEAD' _ "$before_bump_sha" >/dev/null 2>&1; then
    echo "FAIL: expected verify_no_release_since_ref to reject already-bumped package.json"
    exit 1
  fi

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

# 6. A release must publish the exact commit tested under FIPS.
(
  bare="${TMP_DIR}/retry-origin.git"
  release_clone="${TMP_DIR}/retry-release"
  competing_clone="${TMP_DIR}/retry-competing"
  git init --bare -b main "$bare" >/dev/null 2>&1
  git clone "$bare" "$release_clone" >/dev/null 2>&1

  (
    cd "$release_clone"
    git config user.name "Test User"
    git config user.email "test@example.com"
    mkdir -p scripts packages/shared/prisma/migrations/20260101_init packages/shared/clickhouse/migrations/unclustered
    cp "${REPO_ROOT}/scripts/release-preflight.sh" scripts/release-preflight.sh
    printf '{\n  "name": "langfuse",\n  "version": "4.88.0"\n}\n' > package.json
    printf '%s\n' '-- init' > packages/shared/prisma/migrations/20260101_init/migration.sql
    printf '%s\n' '-- init' > packages/shared/clickhouse/migrations/unclustered/0001_init.up.sql
    git add -A
    git commit -m "chore: init" >/dev/null
    git push -u origin main >/dev/null 2>&1
  )

  git clone "$bare" "$competing_clone" >/dev/null 2>&1
  (
    cd "$competing_clone"
    git config user.name "Competing User"
    git config user.email "competing@example.com"
  )

  # 6a. Even a change without migrations invalidates the tested main candidate.
  base_sha="$(git -C "$release_clone" rev-parse HEAD)"
  (
    cd "$release_clone"
    printf '{\n  "name": "langfuse",\n  "version": "4.89.0"\n}\n' > package.json
    git add package.json
    git commit -m "chore: release v4.89.0" >/dev/null
    git tag -a "v4.89.0" -m "Release 4.89.0" HEAD
  )

  (
    cd "$competing_clone"
    printf 'competing change\n' > competing.txt
    git add competing.txt
    git commit -m "feat: competing non-migration PR" >/dev/null
    git push origin main >/dev/null 2>&1
  )
  competing_sha="$(git -C "$competing_clone" rev-parse HEAD)"

  if (cd "$release_clone" && bash -c 'source ./scripts/release-preflight.sh && push_release_with_rebase_retry main v4.89.0 4.89.0 "$1"' _ "$base_sha" >/dev/null 2>&1); then
    echo "FAIL: published a rebased main release without testing the new commit"
    exit 1
  fi
  if [[ "$(git --git-dir="$bare" rev-parse refs/heads/main)" != "$competing_sha" ]] ||
    git --git-dir="$bare" show-ref --verify --quiet refs/tags/v4.89.0; then
    echo "FAIL: the stale release changed main or published a tag"
    exit 1
  fi

  # The maintenance branch still retries a non-migration update.
  git --git-dir="$bare" update-ref refs/heads/v3 "$competing_sha"
  (
    cd "$release_clone"
    bash -c 'source ./scripts/release-preflight.sh && push_release_with_rebase_retry v3 v4.89.0 4.89.0 "$1"' _ "$base_sha" >/dev/null 2>&1
  )

  remote_v3_sha="$(git --git-dir="$bare" rev-parse refs/heads/v3)"
  remote_tag_target="$(git --git-dir="$bare" rev-parse 'refs/tags/v4.89.0^{commit}')"
  if [[ "$remote_v3_sha" != "$remote_tag_target" ]]; then
    echo "FAIL: expected v4.89.0 tag ($remote_tag_target) to point at rebased origin/v3 ($remote_v3_sha)"
    exit 1
  fi
  if ! git --git-dir="$bare" merge-base --is-ancestor "$competing_sha" refs/heads/v3; then
    echo "FAIL: expected rebased origin/v3 to preserve competing commit ($competing_sha)"
    exit 1
  fi

  # 6b. Test and publish from separate checkouts of the same bundle.
  git -C "$release_clone" checkout --detach "$competing_sha" >/dev/null 2>&1
  base_sha2="$(git -C "$release_clone" rev-parse HEAD)"
  (
    cd "$release_clone"
    printf '{\n  "name": "langfuse",\n  "version": "4.90.0"\n}\n' > package.json
    git add package.json
    git commit -m "chore: release v4.90.0" >/dev/null
    git tag -a "v4.90.0" -m "Release 4.90.0" HEAD
    git bundle create "$TMP_DIR/release.bundle" refs/tags/v4.90.0 "^$base_sha2"
  )

  candidate="$(git -C "$release_clone" rev-parse HEAD)"
  for consumer in tests publish; do
    git clone --quiet --depth=1 "file://$bare" "$TMP_DIR/$consumer"
    (
      cd "$TMP_DIR/$consumer"
      source ./scripts/release-preflight.sh
      if (import_release_candidate "$TMP_DIR/release.bundle" v4.90.0 "$base_sha2") >/dev/null 2>&1; then
        echo "FAIL: restored a release with a mismatched candidate SHA"
        exit 1
      fi
      import_release_candidate "$TMP_DIR/release.bundle" v4.90.0 "$candidate"
      [[ "$(git rev-parse HEAD)" == "$base_sha2" ]]
      [[ "$(git rev-parse 'refs/tags/v4.90.0^{commit}')" == "$candidate" ]]
      if [[ "$consumer" == tests ]]; then
        git checkout --quiet --detach "$candidate"
        [[ "$(git rev-parse HEAD)" == "$candidate" ]]
      fi
    )
  done

  # The publisher stays on the base, even while pushing the tested commit.
  git clone --quiet --bare "$bare" "$TMP_DIR/unchanged.git"
  (
    cd "$TMP_DIR/publish"
    git remote set-url origin "$TMP_DIR/unchanged.git"
    source ./scripts/release-preflight.sh
    push_release_with_rebase_retry main v4.90.0 4.90.0 "$base_sha2" >/dev/null 2>&1
    [[ "$(git --git-dir="$TMP_DIR/unchanged.git" rev-parse refs/heads/main)" == "$candidate" ]]
    [[ "$(git --git-dir="$TMP_DIR/unchanged.git" rev-parse 'refs/tags/v4.90.0^{commit}')" == "$candidate" ]]
    git remote set-url origin "file://$bare"
  )

  # 6c. A migration landed during testing.
  (
    cd "$competing_clone"
    git pull --ff-only origin main >/dev/null 2>&1
    mkdir -p packages/shared/prisma/migrations/20261202_competing
    printf '%s\n' '-- migration' > packages/shared/prisma/migrations/20261202_competing/migration.sql
    git add -A
    git commit -m "feat: competing migration PR" >/dev/null
    git push origin main >/dev/null 2>&1
  )

  if (cd "$TMP_DIR/publish" && bash -c 'source ./scripts/release-preflight.sh && push_release_with_rebase_retry main v4.90.0 4.90.0 "$1"' _ "$base_sha2" >/dev/null 2>&1); then
    echo "FAIL: expected push_release_with_rebase_retry to abort when competing commit adds a migration"
    exit 1
  fi
  if git --git-dir="$bare" show-ref --verify --quiet refs/tags/v4.90.0; then
    echo "FAIL: expected v4.90.0 tag not to be pushed when retry aborts on migration"
    exit 1
  fi
)

echo "PASS: release-preflight.sh and release.sh checks passed"
