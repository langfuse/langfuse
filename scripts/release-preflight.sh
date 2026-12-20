#!/usr/bin/env bash

# Shared safety gates run before any path that cuts a release or promotes
# main to production. Sourced by release.sh, release-cloud.sh, and the
# cut-release workflow so local and CI entry points enforce the same checks:
#   - the release is cut from an allowed release branch (`main` or `v3`)
#   - the local branch matches its origin counterpart
#   - for `main` releases only: any migrations on main but not yet on
#     production are confirmed as applied (`main` is the only branch that
#     promotes to Langfuse Cloud; `v3` releases are OSS-only)
# Helpers (log/fail/require_command) are exposed for sourcing callers to reuse.

set -euo pipefail

LOG_PREFIX="${LOG_PREFIX:-release}"
MIGRATION_CONFIRMATION_TOKEN="applied"
RELEASE_BRANCHES=("main" "v3")
PREFLIGHT_MIGRATIONS_CONFIRMED="none"

log() {
  echo "[${LOG_PREFIX}] $*"
}

fail() {
  log "ERROR: $*"
  exit 1
}

require_command() {
  local command_name="$1"
  if ! command -v "$command_name" >/dev/null 2>&1; then
    fail "Required command '$command_name' is not installed."
  fi
}

current_branch() {
  git rev-parse --abbrev-ref HEAD
}

ensure_on_main_branch() {
  local branch
  branch="$(current_branch)"
  if [[ "$branch" != "main" ]]; then
    fail "Current branch is '$branch'. Switch to 'main' before running this command."
  fi
}

ensure_on_release_branch() {
  local branch
  branch="$(current_branch)"
  for allowed in "${RELEASE_BRANCHES[@]}"; do
    if [[ "$branch" == "$allowed" ]]; then
      return 0
    fi
  done
  fail "Current branch is '$branch'. Releases can only be cut from: ${RELEASE_BRANCHES[*]}."
}

ensure_branch_matches_origin() {
  local branch
  branch="$(current_branch)"
  git fetch origin "$branch"

  local local_sha
  local origin_sha
  local_sha="$(git rev-parse HEAD)"
  origin_sha="$(git rev-parse "origin/${branch}")"

  if [[ "$local_sha" != "$origin_sha" ]]; then
    fail "Local ${branch} ($local_sha) is not in sync with origin/${branch} ($origin_sha)."
  fi

  log "Local ${branch} is in sync with origin/${branch} ($local_sha)."
}

fetch_production_branch() {
  git fetch --no-tags origin "+refs/heads/production:refs/remotes/origin/production"

  if ! git show-ref --verify --quiet refs/remotes/origin/production; then
    fail "Could not find remote branch origin/production."
  fi
}

collect_prisma_migrations_between_refs() {
  local base_ref="$1"
  local target_ref="${2:-HEAD}"
  git diff --name-only "${base_ref}..${target_ref}" -- packages/shared/prisma/migrations \
    | awk -F/ 'NF >= 5 {print $5}' \
    | sort -u
}

collect_prisma_migrations_not_in_production() {
  collect_prisma_migrations_between_refs "origin/production" "HEAD"
}

collect_clickhouse_migration_names_at_ref() {
  local ref="$1"
  git ls-tree -r --name-only "$ref" -- packages/shared/clickhouse/migrations \
    | sed -nE 's#.*/([0-9]+_[^.]+)\.(up|down)\.sql$#\1#p' \
    | sort -u
}

collect_clickhouse_migrations_changed_between_refs() {
  local base_ref="$1"
  local target_ref="${2:-HEAD}"
  git diff --name-only "${base_ref}..${target_ref}" -- packages/shared/clickhouse/migrations \
    | sed -nE 's#.*/([0-9]+_[^.]+)\.(up|down)\.sql$#\1#p' \
    | sort -u
}

collect_clickhouse_migrations_not_in_production() {
  comm -23 \
    <(collect_clickhouse_migration_names_at_ref HEAD) \
    <(collect_clickhouse_migration_names_at_ref origin/production)
}

migration_authors() {
  local base_ref="$1"
  local target_ref="$2"
  shift 2
  local authors
  authors="$(git log --format='%aN' "${base_ref}..${target_ref}" -- "$@" \
    | sort -u \
    | awk 'NR > 1 {printf ", "} {printf "%s", $0} END {print ""}')"
  printf '%s\n' "${authors:-unknown (check Git history)}"
}

print_unpromoted_migrations() {
  local prisma_migrations="$1"
  local clickhouse_migrations="$2"
  local base_ref="${3:-origin/production}"
  local target_ref="${4:-HEAD}"
  local migration authors

  echo
  log "🚨🚨🚨 MIGRATIONS REQUIRE ATTENTION 🚨🚨🚨"
  log "Detected migrations in main that are not yet on production. Verify they have been applied before releasing."

  if [[ -n "$prisma_migrations" ]]; then
    log "Postgres (Prisma) migrations not yet promoted:"
    while IFS= read -r migration; do
      [[ -n "$migration" ]] || continue
      authors="$(migration_authors "$base_ref" "$target_ref" "packages/shared/prisma/migrations/$migration")"
      echo "  - $migration (authors: $authors)"
    done <<< "$prisma_migrations"
  fi

  if [[ -n "$clickhouse_migrations" ]]; then
    log "ClickHouse migrations not yet promoted:"
    while IFS= read -r migration; do
      [[ -n "$migration" ]] || continue
      authors="$(migration_authors "$base_ref" "$target_ref" ":(glob)packages/shared/clickhouse/migrations/**/${migration}.*.sql")"
      echo "  - $migration (AUTHORS: $authors)"
    done <<< "$clickhouse_migrations"
  fi
}

verify_no_release_since_ref() {
  local base_ref="$1"
  local target_ref="${2:-HEAD}"

  if ! git merge-base --is-ancestor "$base_ref" "$target_ref" 2>/dev/null; then
    fail "Base ref '${base_ref}' is not an ancestor of '${target_ref}'. Pull the latest branch and re-run 'pnpm run release'."
  fi

  local base_version target_version new_tags
  base_version="$(git show "${base_ref}:package.json" | sed -nE 's/^[[:space:]]*"version"[[:space:]]*:[[:space:]]*"([^"]+)".*/\1/p' | head -n 1)"
  target_version="$(git show "${target_ref}:package.json" | sed -nE 's/^[[:space:]]*"version"[[:space:]]*:[[:space:]]*"([^"]+)".*/\1/p' | head -n 1)"
  if [[ -z "$base_version" || -z "$target_version" ]]; then
    fail "Could not read package.json version at '${base_ref}' or '${target_ref}'."
  fi
  if [[ "$base_version" != "$target_version" ]]; then
    fail "A release already bumped package.json (${base_version} -> ${target_version}) since ${base_ref:0:10}. Do not re-run an already-released workflow; pull the latest branch and run 'pnpm run release' if you intend to cut another release."
  fi

  new_tags="$(git tag --merged "$target_ref" --no-merged "$base_ref" 'v*')"
  if [[ -n "$new_tags" ]]; then
    fail "A release tag already landed since ${base_ref:0:10}: ${new_tags}. Do not re-run an already-released workflow; pull the latest branch and run 'pnpm run release' if you intend to cut another release."
  fi
}

verify_no_new_migrations_since_ref() {
  local base_ref="$1"
  local target_ref="${2:-HEAD}"

  if ! git merge-base --is-ancestor "$base_ref" "$target_ref" 2>/dev/null; then
    fail "Base ref '${base_ref}' is not an ancestor of '${target_ref}'. Pull the latest branch and re-run 'pnpm run release'."
  fi

  local prisma_migrations clickhouse_migrations
  prisma_migrations="$(collect_prisma_migrations_between_refs "$base_ref" "$target_ref")"
  clickhouse_migrations="$(collect_clickhouse_migrations_changed_between_refs "$base_ref" "$target_ref")"

  if [[ -n "$prisma_migrations" || -n "$clickhouse_migrations" ]]; then
    print_unpromoted_migrations "$prisma_migrations" "$clickhouse_migrations" "$base_ref" "$target_ref"
    fail "New Postgres/ClickHouse migrations landed after preflight (${base_ref:0:10}..${target_ref}). Pull the branch, confirm they are applied in production, and re-run 'pnpm run release'."
  fi
}

# The release commit and its tag only exist locally until both FIPS suites
# pass. Each runner starts at the same base and imports the same Git objects.
import_release_candidate() {
  local bundle="$1" tag_name="$2" candidate_sha="$3"
  local tag_ref="refs/tags/${tag_name}"
  git fetch --no-tags "$bundle" "${tag_ref}:${tag_ref}"
  if [[ "$(git rev-parse "${tag_ref}^{commit}")" != "$candidate_sha" ]] ||
    [[ "$(git show -s --format=%P "$candidate_sha")" != "$(git rev-parse HEAD)" ]]; then
    fail "Release candidate does not match the prepared commit and base."
  fi
}

push_release_with_rebase_retry() {
  local target_branch="$1"
  local tag_name="$2"
  local next_version="$3"
  local base_sha="$4"
  local max_attempts="${5:-3}"

  # Publish the candidate without checking out its scripts in the job that
  # holds the release token. Only the v3 maintenance line can rebase.
  local attempt remote_sha candidate_sha
  for ((attempt = 1; attempt <= max_attempts; attempt += 1)); do
    candidate_sha="$(git rev-parse "refs/tags/${tag_name}^{commit}")"
    if git push --atomic origin "${candidate_sha}:refs/heads/${target_branch}" "refs/tags/${tag_name}"; then
      return 0
    fi

    if (( attempt == max_attempts )); then
      fail "Failed to push '${target_branch}' and '${tag_name}' after ${max_attempts} attempts."
    fi

    git fetch --no-tags origin "+refs/heads/${target_branch}:refs/remotes/origin/${target_branch}"
    remote_sha="$(git rev-parse "origin/${target_branch}")"
    if [[ "${remote_sha}" == "${base_sha}" ]]; then
      fail "Push failed even though 'origin/${target_branch}' did not advance (${remote_sha})."
    fi

    verify_no_release_since_ref "${base_sha}" "origin/${target_branch}"
    if [[ "${target_branch}" == "main" ]]; then
      verify_no_new_migrations_since_ref "${base_sha}" "origin/${target_branch}"
      fail "main advanced after FIPS testing. Re-run 'pnpm run release' on the new main to test the new candidate."
    fi

    log "Rebasing the maintenance release onto origin/${target_branch} (attempt ${attempt}/${max_attempts})."
    if ! git -c core.hooksPath=/dev/null rebase --onto "origin/${target_branch}" "${base_sha}" "${candidate_sha}"; then
      git rebase --abort || true
      fail "Could not cleanly rebase release commit onto 'origin/${target_branch}' (${remote_sha}). Re-run 'pnpm run release'."
    fi

    git tag -f -a "${tag_name}" -m "Release ${next_version}" HEAD
    base_sha="${remote_sha}"
  done
}

confirm_migrations_are_applied() {
  local prisma_migrations="$1"
  local clickhouse_migrations="$2"

  print_unpromoted_migrations "$prisma_migrations" "$clickhouse_migrations"

  echo
  log "📣 Authors must apply their migrations AND deploy afterward. Please let the authors know."
  log "🛑 Confirm you have reviewed these migrations and applied them to the production Postgres and ClickHouse databases."
  read -r -p "Type '${MIGRATION_CONFIRMATION_TOKEN}' to continue: " confirmation

  if [[ "$confirmation" != "$MIGRATION_CONFIRMATION_TOKEN" ]]; then
    fail "Confirmation failed. Aborting release."
  fi
}

verify_migrations_confirmed_non_interactive() {
  local confirmation="${1:-}"
  local prisma_migrations
  local clickhouse_migrations
  prisma_migrations="$(collect_prisma_migrations_not_in_production)"
  clickhouse_migrations="$(collect_clickhouse_migrations_not_in_production)"

  if [[ -z "$prisma_migrations" && -z "$clickhouse_migrations" ]]; then
    log "No Prisma or ClickHouse migration differences detected between main and production."
    return 0
  fi

  print_unpromoted_migrations "$prisma_migrations" "$clickhouse_migrations"

  if [[ "$confirmation" != "$MIGRATION_CONFIRMATION_TOKEN" ]]; then
    fail "Unpromoted migrations detected. Confirm they are applied in production by passing confirm_migrations='${MIGRATION_CONFIRMATION_TOKEN}'."
  fi

  log "Unpromoted migrations confirmed as applied."
}

run_release_preflight() {
  PREFLIGHT_MIGRATIONS_CONFIRMED="none"
  ensure_on_release_branch
  ensure_branch_matches_origin

  # Only `main` promotes to Langfuse Cloud production. Releases from other
  # branches never reach the production databases, so confirming migrations
  # against origin/production would be meaningless there.
  if [[ "$(current_branch)" != "main" ]]; then
    log "Skipping production migration check: releases from '$(current_branch)' are OSS-only and never promote to production."
    return 0
  fi

  fetch_production_branch

  local prisma_migrations
  local clickhouse_migrations
  prisma_migrations="$(collect_prisma_migrations_not_in_production)"
  clickhouse_migrations="$(collect_clickhouse_migrations_not_in_production)"

  if [[ -n "$prisma_migrations" || -n "$clickhouse_migrations" ]]; then
    confirm_migrations_are_applied "$prisma_migrations" "$clickhouse_migrations"
    PREFLIGHT_MIGRATIONS_CONFIRMED="${MIGRATION_CONFIRMATION_TOKEN}"
  else
    log "No Prisma or ClickHouse migration differences detected between main and production."
  fi
}

# Run the gates when executed directly; do nothing extra when sourced.
if [[ "${BASH_SOURCE[0]}" == "${0}" ]]; then
  run_release_preflight
fi
