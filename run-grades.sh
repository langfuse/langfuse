#!/usr/bin/env bash
# Usage: run-grades.sh <t1|t2> <worktree>
# Grades every collected candidate of the task that has no result yet, in random order.
set -u
task="$1"
wt="$2"
source /tmp/eval/grade-bases.env
base="$T1BASE"
[ "$task" = "t2" ] && base="$T2BASE"
mkdir -p /tmp/eval/results
for gid in $(awk -F'\t' -v t="$task" '$5 == t { print $1 }' /tmp/eval-private/gradeids.tsv | shuf); do
  out="/tmp/eval/results/$gid.json"
  [ -s "$out" ] && continue
  GRADE_WORKTREE="$wt" node /tmp/eval/grade.mjs --task "$task" --base "$base" \
    --patch "/tmp/eval/grading/$gid.patch" --names "/tmp/eval/grading/$gid.names" \
    --id "$gid" --out "$out"
  # grade.mjs rebuilds shared for a t2 patch that touches it; restore the base build for the next candidate.
  if [ "$task" = "t2" ] && grep -q '^packages/shared/' "/tmp/eval/grading/$gid.names"; then
    (cd "$wt" && pnpm --filter=shared run build > /dev/null 2>&1)
  fi
done
echo "grading $task done"
