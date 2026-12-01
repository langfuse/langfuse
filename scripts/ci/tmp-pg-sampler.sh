#!/usr/bin/env bash
# TEMPORARY measurement helper, removed before merge.
#   tmp-pg-sampler.sh start  -> samples pg_stat_activity once per second in the background
#   tmp-pg-sampler.sh report -> prints peak connections and a per-process breakdown at peak
set -uo pipefail

readonly OUT=/tmp/pg-samples.log

sample_loop() {
  local container
  container="$(docker ps --format '{{.Names}}' | grep -m1 postgres)"
  : > "$OUT"
  while true; do
    local stats breakdown
    stats=$(docker exec "$container" psql -U postgres -tAF' ' -c \
      "SELECT count(*), count(*) FILTER (WHERE backend_type = 'client backend'), count(*) FILTER (WHERE state = 'active'), current_setting('max_connections') FROM pg_stat_activity" 2>/dev/null)
    breakdown=$(sudo ss -Htnp state established '( dport = :5432 )' 2>/dev/null \
      | grep -o 'pid=[0-9]*' | cut -d= -f2 | sort | uniq -c \
      | while read -r n pid; do
          cmd=$(tr '\0' ' ' < "/proc/$pid/cmdline" 2>/dev/null | grep -oE 'vitest[^ ]*|next-server|next start|next-router-worker|dist/index.js|otel[^ ]*|node [^ ]*' | head -n1)
          echo "${n}x${cmd:-?}"
        done | sort | uniq -c | tr -s ' ' | tr '\n' ',')
    echo "$(date +%s) ${stats:-0 0 0 0} ${breakdown}" >> "$OUT"
    sleep 1
  done
}

case "${1:-}" in
  start)
    nohup bash "$0" loop > /dev/null 2>&1 &
    ;;
  loop)
    sample_loop
    ;;
  report)
    if [ ! -s "$OUT" ]; then echo "no samples"; exit 0; fi
    echo "samples: $(wc -l < "$OUT")"
    echo "max_connections: $(awk 'NR==1{print $5}' "$OUT")"
    echo "peak total backends: $(awk '{print $2}' "$OUT" | sort -n | tail -n1)"
    echo "peak client backends: $(awk '{print $3}' "$OUT" | sort -n | tail -n1)"
    echo "peak active: $(awk '{print $4}' "$OUT" | sort -n | tail -n1)"
    echo "p50/p95 client backends: $(awk '{print $3}' "$OUT" | sort -n | awk '{a[NR]=$1} END{print a[int(NR*0.5)+1] "/" a[int(NR*0.95)+1]}')"
    echo "samples at >= 90 clients: $(awk '$3 >= 90' "$OUT" | wc -l)"
    echo "top 5 samples (epoch total clients active max breakdown[count x connections x process]):"
    sort -k3 -n -r "$OUT" | head -n5
    ;;
esac
