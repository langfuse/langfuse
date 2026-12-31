#!/usr/bin/env bash

set -euo pipefail

readonly eks_cluster="langfuse-preview"
readonly eks_region="eu-west-1"
readonly default_aws_profile="cursor-cloud-agent"
readonly port_forward_timeout_seconds="${PREVIEW_PORT_FORWARD_TIMEOUT_SECONDS:-30}"

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"

usage() {
  cat <<'EOF'
Usage: bash scripts/agents/preview-seed.sh <PR_NUMBER> <scenario> [scenario flags...]

Run direct DB seeding (`pnpm run seed:scenario`) against a Langfuse PR preview
environment (`langfuse-pr-<PR_NUMBER>`) on the `langfuse-preview` EKS cluster
in `eu-west-1`.

Examples:
  bash scripts/agents/preview-seed.sh 42 deep-chain --v4
  bash scripts/agents/preview-seed.sh 42 trace-tree --observations 100 --v4
  AWS_PROFILE=preview bash scripts/agents/preview-seed.sh 42 many-traces --count 1000

Environment variables:
  AWS_PROFILE                           AWS CLI profile (default: cursor-cloud-agent)
  PREVIEW_PORT_FORWARD_TIMEOUT_SECONDS  Seconds to wait for each port-forward (default: 30)
EOF
}

if [[ "${1:-}" == "-h" || "${1:-}" == "--help" ]]; then
  usage
  exit 0
fi

if [[ $# -lt 2 ]]; then
  echo "Error: expected <PR_NUMBER> and <scenario> arguments." >&2
  usage >&2
  exit 1
fi

pr_number="$1"
shift

if [[ "${1:-}" == "--" ]]; then
  shift
fi

if [[ $# -lt 1 ]]; then
  echo "Error: missing <scenario> argument." >&2
  usage >&2
  exit 1
fi

# Strictly require a positive integer PR number and enforce the preview
# namespace pattern so this script can never target staging or production.
if [[ ! "$pr_number" =~ ^[1-9][0-9]*$ ]]; then
  echo "Error: PR_NUMBER must be a positive integer (got '$pr_number')." >&2
  exit 1
fi

namespace="langfuse-pr-${pr_number}"
if [[ ! "$namespace" =~ ^langfuse-pr-[0-9]+$ ]]; then
  echo "Error: refusing target namespace '$namespace' (must match ^langfuse-pr-[0-9]+\$)." >&2
  exit 1
fi

for required_cmd in aws kubectl pnpm node base64; do
  if ! command -v "$required_cmd" >/dev/null 2>&1; then
    echo "Error: required command '$required_cmd' is not installed or not in PATH." >&2
    exit 1
  fi
done

aws_profile="${AWS_PROFILE:-$default_aws_profile}"
preview_url="https://pr-${pr_number}.preview.langfuse.com"

tmpdir="$(mktemp -d)"
kubeconfig_file="$tmpdir/kubeconfig"
pf_pids=()

cleanup() {
  local pid
  if (( ${#pf_pids[@]} > 0 )); then
    for pid in "${pf_pids[@]}"; do
      if kill -0 "$pid" 2>/dev/null; then
        kill "$pid" 2>/dev/null || true
        wait "$pid" 2>/dev/null || true
      fi
    done
  fi
  if [[ -n "${tmpdir:-}" && -d "$tmpdir" ]]; then
    rm -rf "$tmpdir"
  fi
}

trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

export AWS_PROFILE="$aws_profile"
export KUBECONFIG="$kubeconfig_file"

echo "Configuring kubeconfig for cluster '${eks_cluster}' (${eks_region}) using AWS profile '${aws_profile}'..." >&2
aws eks update-kubeconfig \
  --name "$eks_cluster" \
  --region "$eks_region" \
  --profile "$aws_profile" \
  --kubeconfig "$kubeconfig_file" >/dev/null

read_secret_key() {
  local key="$1"
  local encoded
  if ! encoded="$(kubectl -n "$namespace" get secret langfuse-secrets -o "jsonpath={.data.${key}}")"; then
    echo "Error: failed to read secret 'langfuse-secrets' in namespace '${namespace}'. Ensure the PR preview deployment is ready and awake." >&2
    return 1
  fi
  if [[ -z "$encoded" ]]; then
    echo "Error: secret key '${key}' is empty or missing in 'langfuse-secrets' (${namespace})." >&2
    return 1
  fi
  printf '%s' "$encoded" | base64 -d
}

url_encode_stdin() {
  node -e 'const fs = require("node:fs"); process.stdout.write(encodeURIComponent(fs.readFileSync(0, "utf8")));'
}

echo "Reading datastore credentials from '${namespace}/langfuse-secrets'..." >&2
pg_password="$(read_secret_key "postgres-password")"
ch_password="$(read_secret_key "clickhouse-password")"
pg_password_encoded="$(printf '%s' "$pg_password" | url_encode_stdin)"
unset pg_password

pg_svc="svc/${namespace}-postgresql"
ch_svc="$(kubectl -n "$namespace" get svc -o name | grep 'clickhouse' | head -n 1 || true)"
if [[ -z "$ch_svc" ]]; then
  echo "Error: no ClickHouse service found in namespace '${namespace}'. Ensure the PR preview deployment is ready and awake." >&2
  exit 1
fi

start_port_forward() {
  local target="$1"
  local remote_port="$2"
  local log_file="$3"
  local port_var_name="$4"

  kubectl -n "$namespace" port-forward --address 127.0.0.1 "$target" "0:${remote_port}" >"$log_file" 2>&1 &
  local pid=$!
  pf_pids+=("$pid")

  local local_port=""
  local deadline=$((SECONDS + port_forward_timeout_seconds))
  while (( SECONDS < deadline )); do
    if ! kill -0 "$pid" 2>/dev/null; then
      echo "Error: kubectl port-forward for ${target}:${remote_port} exited unexpectedly:" >&2
      cat "$log_file" >&2
      return 1
    fi

    local_port="$(sed -nE 's/.*Forwarding from 127\.0\.0\.1:([0-9]+) -> .*/\1/p' "$log_file" | head -n 1)"
    if [[ -n "$local_port" ]]; then
      if (exec 3<>"/dev/tcp/127.0.0.1/${local_port}") 2>/dev/null; then
        printf -v "$port_var_name" '%s' "$local_port"
        return 0
      fi
    fi
    sleep 0.2
  done

  echo "Error: timed out after ${port_forward_timeout_seconds}s waiting for ${target}:${remote_port} port-forward." >&2
  cat "$log_file" >&2
  return 1
}

pg_local_port=""
ch_local_port=""

echo "Starting port-forwards for Postgres (${pg_svc}) and ClickHouse (${ch_svc}) in '${namespace}'..." >&2
start_port_forward "$pg_svc" 5432 "$tmpdir/pg-pf.log" pg_local_port
start_port_forward "$ch_svc" 8123 "$tmpdir/ch-pf.log" ch_local_port

echo "Running seed:scenario against ${preview_url} (Postgres :${pg_local_port}, ClickHouse :${ch_local_port})..." >&2

database_url="postgresql://postgres:${pg_password_encoded}@127.0.0.1:${pg_local_port}/postgres_langfuse"
unset pg_password_encoded

cd "$repo_root"
DATABASE_URL="$database_url" \
DIRECT_URL="$database_url" \
CLICKHOUSE_URL="http://127.0.0.1:${ch_local_port}" \
CLICKHOUSE_USER="default" \
CLICKHOUSE_PASSWORD="$ch_password" \
CLICKHOUSE_CLUSTER_ENABLED="false" \
NEXTAUTH_URL="$preview_url" \
  pnpm --filter=shared run seed:scenario -- "$@"
