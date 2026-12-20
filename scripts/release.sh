#!/usr/bin/env bash

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

LOG_PREFIX="release"
# shellcheck source=scripts/release-preflight.sh
source "${SCRIPT_DIR}/release-preflight.sh"

RELEASE_WORKFLOW_FILE="cut-release.yml"

ARG_BUMP=""
ARG_DRY_RUN="false"

usage() {
  cat <<'EOF'
Usage: pnpm run release [-- <patch|minor|major>] [--dry-run]

Runs release preflight checks (branch, clean working tree, origin sync, and unpromoted
Postgres/ClickHouse migrations on main) and dispatches the release GitHub Actions workflow.
EOF
}

parse_args() {
  while [[ $# -gt 0 ]]; do
    case "$1" in
      patch | minor | major)
        if [[ -n "$ARG_BUMP" ]]; then
          fail "Version bump already set to '${ARG_BUMP}'."
        fi
        ARG_BUMP="$1"
        shift
        ;;
      --dry-run)
        ARG_DRY_RUN="true"
        shift
        ;;
      -h | --help)
        usage
        exit 0
        ;;
      --)
        shift
        ;;
      *)
        fail "Unknown argument '$1'. Run with --help for usage."
        ;;
    esac
  done
}

ensure_clean_working_tree() {
  if ! git diff --quiet || ! git diff --cached --quiet; then
    fail "Working tree has uncommitted changes. Commit or stash them before releasing."
  fi
}

prompt_version_choice() {
  local current_version="$1"
  local branch="$2"
  local expected_sha="$3"
  local choice

  echo
  log "Current version: v${current_version} (branch: ${branch}, HEAD: ${expected_sha:0:10})"
  read -r -p "Enter version bump (patch, minor, or major): " choice

  case "$choice" in
    patch | minor | major) ARG_BUMP="$choice" ;;
    *)
      fail "Invalid selection '${choice}'. Expected patch, minor, or major."
      ;;
  esac
}

confirm_major_bump() {
  local current_version="$1"
  local next_major confirmation
  next_major="$(( ${current_version%%.*} + 1 ))"

  echo
  log "🚨 Are you sure you want to release a new MAJOR version (v${current_version} -> v${next_major}.0.0)?"
  read -r -p "Type 'yes' to continue: " confirmation

  if [[ "$confirmation" != "yes" ]]; then
    fail "Major release cancelled."
  fi
}

open_url_in_browser() {
  local url="$1"
  if [[ "${RELEASE_NO_OPEN:-0}" == "1" ]]; then
    return 0
  fi

  case "$(uname -s)" in
    Darwin)
      if command -v open >/dev/null 2>&1; then
        open "$url" >/dev/null 2>&1 || true
      fi
      ;;
    Linux)
      if command -v xdg-open >/dev/null 2>&1; then
        xdg-open "$url" </dev/null >/dev/null 2>&1 &
        disown 2>/dev/null || true
      fi
      ;;
    MINGW* | MSYS* | CYGWIN*)
      if command -v cmd.exe >/dev/null 2>&1; then
        MSYS_NO_PATHCONV=1 cmd.exe /c start "" "$url" </dev/null >/dev/null 2>&1 || true
      fi
      ;;
  esac
}

latest_dispatch_run() {
  local branch="$1"
  gh run list \
    --workflow "$RELEASE_WORKFLOW_FILE" \
    --branch "$branch" \
    --event workflow_dispatch \
    --limit 1 \
    --json databaseId,url \
    --jq '.[0] | "\(.databaseId // "")|\(.url // "")"' 2>/dev/null || true
}

resolve_run_url() {
  local branch="$1"
  local dispatch_output="$2"
  local previous_run_id="$3"
  local fallback_url="https://github.com/langfuse/langfuse/actions/workflows/${RELEASE_WORKFLOW_FILE}"

  local direct_url
  direct_url="$(printf '%s\n' "$dispatch_output" | grep -Eo 'https://github\.com/[^[:space:]]+/actions/runs/[0-9]+' | head -n 1 || true)"
  if [[ -n "$direct_url" ]]; then
    printf '%s\n' "$direct_url"
    return 0
  fi

  local attempts="${RELEASE_RUN_LOOKUP_ATTEMPTS:-5}"
  local attempt entry run_id run_url
  for ((attempt = 1; attempt <= attempts; attempt += 1)); do
    sleep 1
    entry="$(latest_dispatch_run "$branch")"
    run_id="${entry%%|*}"
    run_url="${entry#*|}"
    if [[ -n "$run_id" && "$run_id" != "$previous_run_id" && -n "$run_url" ]]; then
      printf '%s\n' "$run_url"
      return 0
    fi
  done

  printf '%s\n' "$fallback_url"
}

dispatch_release_workflow() {
  local branch="$1"
  local expected_sha="$2"

  local -a gh_args=(
    workflow run "$RELEASE_WORKFLOW_FILE"
    --ref "$branch"
    -f "version=${ARG_BUMP}"
    -f "expected_sha=${expected_sha}"
    -f "confirm_migrations=${PREFLIGHT_MIGRATIONS_CONFIRMED}"
    -f "dry_run=${ARG_DRY_RUN}"
  )

  local previous_entry previous_run_id dispatch_output run_url
  previous_entry="$(latest_dispatch_run "$branch")"
  previous_run_id="${previous_entry%%|*}"

  log "Triggering workflow '${RELEASE_WORKFLOW_FILE}' on '${branch}' (bump=${ARG_BUMP}, dry_run=${ARG_DRY_RUN})..."
  if ! dispatch_output="$(gh "${gh_args[@]}" 2>&1)"; then
    printf '%s\n' "$dispatch_output" >&2
    fail "Failed to dispatch '${RELEASE_WORKFLOW_FILE}'."
  fi
  run_url="$(resolve_run_url "$branch" "$dispatch_output" "$previous_run_id")"

  echo
  log "Workflow run: ${run_url}"
  if [[ "$branch" == "main" && "$ARG_DRY_RUN" == "false" ]]; then
    log "The release candidate must pass both FIPS jobs before approval opens."
  fi
  log "🚨 Request approval from another maintainer on the run above so the release can proceed."
  open_url_in_browser "$run_url"
}

main() {
  parse_args "$@"

  require_command gh
  require_command node

  if ! gh auth status >/dev/null 2>&1; then
    fail "GitHub CLI is not authenticated. Run 'gh auth login' and retry."
  fi

  ensure_clean_working_tree
  run_release_preflight

  local branch expected_sha current_version
  branch="$(current_branch)"
  expected_sha="$(git rev-parse HEAD)"
  current_version="$(node -p "require('./package.json').version")"

  if [[ -z "$ARG_BUMP" ]]; then
    prompt_version_choice "$current_version" "$branch" "$expected_sha"
  fi

  if [[ "$ARG_BUMP" == "major" ]]; then
    confirm_major_bump "$current_version"
  fi

  dispatch_release_workflow "$branch" "$expected_sha"
}

main "$@"
