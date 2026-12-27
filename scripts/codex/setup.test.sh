#!/usr/bin/env bash

set -euo pipefail

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
tmpdir="$(mktemp -d)"

cleanup() {
  rm -rf "$tmpdir"
}

trap cleanup EXIT

repo_copy="$tmpdir/repo"
pnpm_log="$tmpdir/pnpm.log"

mkdir -p "$tmpdir/bin" "$repo_copy/scripts/agents" "$repo_copy/scripts/codex"

cp "$repo_root/scripts/agents/enable-pnpm.sh" "$repo_copy/scripts/agents/enable-pnpm.sh"
cp "$repo_root/scripts/agents/setup.sh" "$repo_copy/scripts/agents/setup.sh"
cp "$repo_root/scripts/agents/setup-cursor-cloud.sh" "$repo_copy/scripts/agents/setup-cursor-cloud.sh"
cp "$repo_root/scripts/codex/setup.sh" "$repo_copy/scripts/codex/setup.sh"
cp "$repo_root/package.json" "$repo_copy/package.json"
cp "$repo_root/.env.dev.example" "$repo_copy/.env.dev.example"
cp "$repo_root/.env.test.example" "$repo_copy/.env.test.example"

chmod +x \
  "$repo_copy/scripts/agents/setup.sh" \
  "$repo_copy/scripts/agents/setup-cursor-cloud.sh" \
  "$repo_copy/scripts/codex/setup.sh"

cat <<EOF > "$tmpdir/bin/pnpm"
#!/usr/bin/env bash
if [[ "\${1:-}" == "--version" ]]; then
  node -p "require('./package.json').devEngines.packageManager.version"
  exit 0
fi
printf '%s\n' "\$*" >> "$pnpm_log"
exit 0
EOF

cat <<'EOF' > "$tmpdir/bin/uname"
#!/usr/bin/env bash
echo Linux
EOF

chmod +x "$tmpdir/bin/pnpm" "$tmpdir/bin/uname"

# Use real npm to catch bin-link collisions with a standalone pnpm.
(
  cd "$repo_copy"
  real_npm="$(command -v npm)"
  export npm_config_prefix="$tmpdir/stale" npm_config_cache="$tmpdir/npm-cache" npm_config_offline=true
  mkdir -p "$npm_config_prefix/bin" "$tmpdir/pnpm"
  for tool in bash node mkdir ln; do
    ln -s "$(command -v "$tool")" "$npm_config_prefix/bin/$tool"
  done
  echo '{"name":"pnpm","version":"1.0.0","bin":"pnpm"}' > "$tmpdir/pnpm/package.json"
  cp "$tmpdir/bin/pnpm" "$tmpdir/pnpm/pnpm"
  printf '#!/usr/bin/env bash\necho 0.0.0\n' > "$npm_config_prefix/bin/pnpm"
  chmod +x "$npm_config_prefix/bin/pnpm"
  export PATH="$npm_config_prefix/bin"
  npm() {
    if [[ "$1" == install ]]; then
      set -- "${@:1:$#-1}" "$tmpdir/pnpm"
    fi
    "$real_npm" "$@"
  }
  source scripts/agents/enable-pnpm.sh
  [[ "$(pnpm --version)" == "$(node -p "require('./package.json').devEngines.packageManager.version")" ]]
)

assert_file_contains() {
  local file_path="$1"
  local expected="$2"
  local message="$3"

  if ! grep -Fqx -- "$expected" "$file_path"; then
    echo "$message"
    echo "missing line: $expected"
    exit 1
  fi
}

run_setup() {
  (
    cd "$repo_copy"
    PATH="$tmpdir/bin:$PATH" bash scripts/codex/setup.sh
  )
}

run_setup

if ! cmp -s "$repo_copy/.env.dev.example" "$repo_copy/.env"; then
  echo ".env should be created from .env.dev.example when missing"
  exit 1
fi

if ! cmp -s "$repo_copy/.env.test.example" "$repo_copy/.env.test"; then
  echo ".env.test should be created from .env.test.example when missing"
  exit 1
fi

cat <<'EOF' > "$repo_copy/.env"
WORKTREE_ONLY=keep-me
EOF

run_setup

assert_file_contains \
  "$repo_copy/.env" \
  "WORKTREE_ONLY=keep-me" \
  "setup.sh should not overwrite an existing .env"

assert_file_contains \
  "$repo_copy/.env.test" \
  'DATABASE_URL="postgresql://postgres:postgres@localhost:5432/langfuse_test?connection_limit=5"' \
  "setup.sh should preserve the existing .env.test on rerun"

assert_file_contains \
  "$pnpm_log" \
  "install --frozen-lockfile" \
  "setup.sh should install workspace dependencies"

assert_file_contains \
  "$pnpm_log" \
  "run playwright:install" \
  "shared setup should install Playwright without changing host packages"

assert_file_contains \
  "$pnpm_log" \
  "--filter=shared run db:generate" \
  "setup.sh should generate the shared Prisma client explicitly before the workspace-wide task"

assert_file_contains \
  "$pnpm_log" \
  "run db:generate" \
  "setup.sh should generate Prisma artifacts"

(
  cd "$repo_copy"
  PATH="$tmpdir/bin:$PATH" bash scripts/agents/setup-cursor-cloud.sh
)

assert_file_contains \
  "$pnpm_log" \
  "--filter web exec playwright install-deps chromium" \
  "Cursor Cloud setup should install Playwright's Linux dependencies"

echo "setup.sh example bootstrap regression test passed"
