#!/usr/bin/env bash

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

LOG_PREFIX="release"
# shellcheck source=scripts/release-preflight.sh
source "${SCRIPT_DIR}/release-preflight.sh"

RELEASE_WORKFLOW_FILE="cut-release.yml"
MAJOR_CONFIRMATION_TOKEN="RELEASE MAJOR"

ARG_BUMP=""
ARG_DRY_RUN="false"
CONFIRMED_MAJOR=""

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
  echo "Select version bump:"
  echo "  1) patch"
  echo "  2) minor"
  echo "  3) major"
  read -r -p "Choice [1-3]: " choice

  case "$choice" in
    1 | patch) ARG_BUMP="patch" ;;
    2 | minor) ARG_BUMP="minor" ;;
    3 | major) ARG_BUMP="major" ;;
    *)
      fail "Invalid selection '${choice}'. Aborting release."
      ;;
  esac
}

confirm_major_bump() {
  echo
  log "Major version bump requested."
  read -r -p "Type '${MAJOR_CONFIRMATION_TOKEN}' to confirm: " CONFIRMED_MAJOR
  if [[ "$CONFIRMED_MAJOR" != "$MAJOR_CONFIRMATION_TOKEN" ]]; then
    fail "Major release confirmation failed. Aborting release."
  fi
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

  if [[ -n "$CONFIRMED_MAJOR" ]]; then
    gh_args+=(-f "confirm_major=${CONFIRMED_MAJOR}")
  fi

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

  if [[ "$ARG_BUMP" == "major" ]]; then
    confirm_major_bump
  fi

  dispatch_release_workflow "$branch" "$expected_sha"
}

main "$@"
