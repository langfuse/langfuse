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

  log "Triggering workflow '${RELEASE_WORKFLOW_FILE}' on '${branch}' (bump=${ARG_BUMP}, dry_run=${ARG_DRY_RUN})..."
  gh "${gh_args[@]}"
  log "Workflow dispatched successfully."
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

  dispatch_release_workflow "$branch" "$expected_sha"
}

main "$@"
