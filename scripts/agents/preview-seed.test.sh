#!/usr/bin/env bash

set -euo pipefail

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
script_path="$repo_root/scripts/agents/preview-seed.sh"
tmpdir="$(mktemp -d)"
command_log="$tmpdir/commands.log"
pf_pid_log="$tmpdir/pf.pids"

cleanup() {
  if [[ -f "$pf_pid_log" ]]; then
    while read -r pid; do
      if [[ -n "$pid" ]] && kill -0 "$pid" 2>/dev/null; then
        kill "$pid" 2>/dev/null || true
      fi
    done < "$pf_pid_log"
  fi
  rm -rf "$tmpdir"
}

trap cleanup EXIT
mkdir -p "$tmpdir/bin"

readonly pg_secret_plain="pg+s3cr3t/p@ss=1"
readonly ch_secret_plain="ch_s3cr3t_val_2"
pg_secret_b64="$(printf '%s' "$pg_secret_plain" | base64 | tr -d '\n')"
ch_secret_b64="$(printf '%s' "$ch_secret_plain" | base64 | tr -d '\n')"

cat <<EOF > "$tmpdir/bin/aws"
#!/usr/bin/env bash
printf 'aws %s\n' "\$*" >> "$command_log"
exit 0
EOF

cat <<EOF > "$tmpdir/bin/kubectl"
#!/usr/bin/env bash
printf 'kubectl %s\n' "\$*" >> "$command_log"
if [[ "\${3:-}" == "get" && "\${4:-}" == "secret" && "\${5:-}" == "langfuse-secrets" ]]; then
  if [[ "\${7:-}" == "jsonpath={.data.postgres-password}" ]]; then
    printf '%s' "$pg_secret_b64"
    exit 0
  fi
  if [[ "\${7:-}" == "jsonpath={.data.clickhouse-password}" ]]; then
    printf '%s' "$ch_secret_b64"
    exit 0
  fi
  exit 1
fi
if [[ "\${3:-}" == "get" && "\${4:-}" == "svc" ]]; then
  printf 'service/langfuse-pr-42-postgresql\nservice/langfuse-pr-42-clickhouse\n'
  exit 0
fi
if [[ "\${3:-}" == "port-forward" ]]; then
  remote_port="\${7#*:}"
  echo "\$\$" >> "$pf_pid_log"
  exec node -e '
    const net = require("node:net");
    const remotePort = process.argv[1];
    const server = net.createServer((socket) => socket.end());
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      console.log("Forwarding from 127.0.0.1:" + port + " -> " + remotePort);
    });
    process.on("SIGTERM", () => process.exit(0));
    process.on("SIGINT", () => process.exit(0));
  ' "\$remote_port"
fi
exit 0
EOF

cat <<EOF > "$tmpdir/bin/pnpm"
#!/usr/bin/env bash
printf 'pnpm %s\n' "\$*" >> "$command_log"
printf 'env DATABASE_URL=%s\n' "\${DATABASE_URL-<unset>}" >> "$command_log"
printf 'env DIRECT_URL=%s\n' "\${DIRECT_URL-<unset>}" >> "$command_log"
printf 'env CLICKHOUSE_URL=%s\n' "\${CLICKHOUSE_URL-<unset>}" >> "$command_log"
printf 'env CLICKHOUSE_USER=%s\n' "\${CLICKHOUSE_USER-<unset>}" >> "$command_log"
printf 'env CLICKHOUSE_PASSWORD=%s\n' "\${CLICKHOUSE_PASSWORD-<unset>}" >> "$command_log"
printf 'env CLICKHOUSE_CLUSTER_ENABLED=%s\n' "\${CLICKHOUSE_CLUSTER_ENABLED-<unset>}" >> "$command_log"
printf 'env NEXTAUTH_URL=%s\n' "\${NEXTAUTH_URL-<unset>}" >> "$command_log"
printf '{"ok":true}\n'
exit 0
EOF

chmod +x "$tmpdir/bin/aws" "$tmpdir/bin/kubectl" "$tmpdir/bin/pnpm"

assert_rejected() {
  local label="$1"
  shift
  if PATH="$tmpdir/bin:$PATH" bash "$script_path" "$@" >/dev/null 2>&1; then
    echo "Expected failure for case: $label" >&2
    exit 1
  fi
}

# 1. Strict PR number & namespace validation
assert_rejected "missing args"
assert_rejected "missing scenario" 42
assert_rejected "missing scenario after --" 42 --
assert_rejected "zero PR number" 0 deep-chain
assert_rejected "leading zero PR number" 042 deep-chain
assert_rejected "staging target" staging deep-chain
assert_rejected "production target" production deep-chain
assert_rejected "non-numeric suffix" 42-prod deep-chain

# 2. Successful run with default AWS profile (cursor-cloud-agent)
run_output="$tmpdir/run1.out"
PATH="$tmpdir/bin:$PATH" env -u AWS_PROFILE \
  bash "$script_path" 42 deep-chain --v4 >"$run_output" 2>&1

if grep -Fq "$pg_secret_plain" "$run_output" || grep -Fq "$ch_secret_plain" "$run_output"; then
  echo "Secret value leaked into script output!" >&2
  exit 1
fi

assert_log_contains() {
  local expected="$1"
  if ! grep -Fq -- "$expected" "$command_log"; then
    echo "Missing expected log entry: $expected" >&2
    cat "$command_log" >&2
    exit 1
  fi
}

assert_log_contains "aws eks update-kubeconfig --name langfuse-preview --region eu-west-1 --profile cursor-cloud-agent"
assert_log_contains "kubectl -n langfuse-pr-42 get secret langfuse-secrets -o jsonpath={.data.postgres-password}"
assert_log_contains "kubectl -n langfuse-pr-42 get secret langfuse-secrets -o jsonpath={.data.clickhouse-password}"
assert_log_contains "kubectl -n langfuse-pr-42 port-forward --address 127.0.0.1 svc/langfuse-pr-42-postgresql 0:5432"
assert_log_contains "kubectl -n langfuse-pr-42 port-forward --address 127.0.0.1 service/langfuse-pr-42-clickhouse 0:8123"
assert_log_contains "pnpm --filter=shared run seed:scenario -- deep-chain --v4"
assert_log_contains "env CLICKHOUSE_USER=default"
assert_log_contains "env CLICKHOUSE_PASSWORD=$ch_secret_plain"
assert_log_contains "env CLICKHOUSE_CLUSTER_ENABLED=false"
assert_log_contains "env NEXTAUTH_URL=https://pr-42.preview.langfuse.com"

# Verify URL-encoded Postgres password in DATABASE_URL and DIRECT_URL
if ! grep -Eq '^env DATABASE_URL=postgresql://postgres:pg%2Bs3cr3t%2Fp%40ss%3D1@127\.0\.0\.1:[0-9]+/postgres_langfuse$' "$command_log"; then
  echo "DATABASE_URL missing or password not URL-encoded:" >&2
  grep '^env DATABASE_URL=' "$command_log" >&2 || true
  exit 1
fi
if ! grep -Eq '^env DIRECT_URL=postgresql://postgres:pg%2Bs3cr3t%2Fp%40ss%3D1@127\.0\.0\.1:[0-9]+/postgres_langfuse$' "$command_log"; then
  echo "DIRECT_URL missing or password not URL-encoded:" >&2
  grep '^env DIRECT_URL=' "$command_log" >&2 || true
  exit 1
fi

# Verify background port-forward processes were cleaned up on exit
while read -r pid; do
  if [[ -n "$pid" ]] && kill -0 "$pid" 2>/dev/null; then
    echo "Port-forward process $pid was not cleaned up on exit!" >&2
    exit 1
  fi
done < "$pf_pid_log"

# 3. Respects pre-set AWS_PROFILE
: > "$command_log"
PATH="$tmpdir/bin:$PATH" AWS_PROFILE="custom-preview-profile" \
  bash "$script_path" 42 -- many-traces --count 10 >/dev/null 2>&1

assert_log_contains "aws eks update-kubeconfig --name langfuse-preview --region eu-west-1 --profile custom-preview-profile"
assert_log_contains "pnpm --filter=shared run seed:scenario -- many-traces --count 10"

echo "preview-seed.sh regression test passed"
