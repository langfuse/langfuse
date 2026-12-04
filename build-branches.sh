#!/usr/bin/env bash
# Builds one orphan eval branch per task x condition from the neutral grading bases.
# Every branch has the same code; only the agent-facing text differs.
set -euo pipefail
source /tmp/eval/grade-bases.env
PRE=9faf776bf6
REPO=/agent/repos/langfuse
BUILD=/tmp/evalbuild
KEY=/tmp/eval-private/key.tsv
mkdir -p /tmp/eval-private
: > "$KEY"

OPS_SKILLS=(git-workflow cursor-agents-workflow langfuse-previews linear-agent-writes housekeeping
  datadog-query-recipes debug-issue-with-datadog infra-scaling analyze-cloud-costs weekly-production-review
  add-to-dependabot-csv add-model-price create-repo-agent pnpm-upgrade-package changelog-writing grill-me)

[ -d "$BUILD" ] || git -C "$REPO" worktree add -q --detach "$BUILD" "$HEADSHA"

apply_condition() {
  local cond="$1"
  case "$cond" in
    A)
      git rm -rq .agents/skills
      git checkout -q "$PRE" -- .agents/skills web/.agents
      git diff --name-only --diff-filter=MD "$PRE" "$HEADSHA" -- '*.md' ':(exclude).agents/skills/**' ':(exclude)web/.agents/**' |
        while read -r file; do git checkout -q "$PRE" -- "$file"; done
      ;;
    B)
      for skill in "${OPS_SKILLS[@]}"; do git rm -rq ".agents/skills/$skill"; done
      ;;
    C)
      git rm -rq .agents/skills .agents/README.md REVIEW.md
      git ls-files '*AGENTS.md' | grep -v -x -e 'AGENTS.md' -e '.agents/AGENTS.md' | while read -r file; do git rm -q "$file"; done
      ;;
  esac
}

for task in t1 t2; do
  base_var="${task^^}BASE"
  for cond in A B C; do
    cd "$BUILD"
    git reset -q --hard "${!base_var}"
    git clean -fdq
    apply_condition "$cond"
    tree=$(git write-tree)
    commit=$(GIT_AUTHOR_NAME=workspace GIT_AUTHOR_EMAIL=workspace@example.invalid \
      GIT_COMMITTER_NAME=workspace GIT_COMMITTER_EMAIL=workspace@example.invalid \
      GIT_AUTHOR_DATE="2026-12-01T00:00:00Z" GIT_COMMITTER_DATE="2026-12-01T00:00:00Z" \
      git commit-tree "$tree" -m "Workspace snapshot")
    branch="nimarcu/eval-$(openssl rand -hex 4)-388d"
    printf '%s\t%s\t%s\t%s\n' "$branch" "$task" "$cond" "$commit" >> "$KEY"
  done
done
git -C "$BUILD" reset -q --hard "$HEADSHA"
cat "$KEY"
