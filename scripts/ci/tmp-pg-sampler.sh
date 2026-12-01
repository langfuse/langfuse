#!/usr/bin/env bash
# TEMPORARY measurement helper, removed before merge.
#   tmp-pg-sampler.sh start  -> samples pg_stat_activity once per second in the background
#   tmp-pg-sampler.sh report -> prints peak connections and a per-process breakdown at peak
# Diagnostic only: the report never fails the job.
set -u

readonly OUT=/tmp/pg-samples.log
readonly FAILED=/tmp/pg-samples-failed.log

sample_loop() {
  local container
  container="$(docker ps --format '{{.Names}}' | grep -m1 postgres)"
  : > "$OUT"
  : > "$FAILED"
  while true; do
    # Only sample while the Vitest run is alive, so both web jobs measure the
    # same window (tests-fips builds and starts Langfuse inside its step).
    if ! pgrep -f "vitest run" > /dev/null; then
      sleep 1
      continue
    fi
    local stats breakdown
    stats=$(docker exec "$container" psql -U postgres -tAF' ' -c \
      "SELECT count(*), count(*) FILTER (WHERE backend_type = 'client backend'), count(*) FILTER (WHERE state = 'active'), current_setting('max_connections') FROM pg_stat_activity" 2>&1)
    if ! [[ "$stats" =~ ^[0-9]+\ [0-9]+\ [0-9]+\ [0-9]+$ ]]; then
      echo "$(date +%s) ${stats//$'\n'/ }" >> "$FAILED"
      sleep 1
      continue
    fi
    # docker-proxy relays every host connection, so its sockets are skipped to
    # avoid counting each client twice.
    breakdown=$(sudo ss -Htnp state established '( dport = :5432 )' 2>/dev/null \
      | grep -v docker-proxy \
      | grep -o 'pid=[0-9]*' | cut -d= -f2 | sort | uniq -c \
      | while read -r n pid; do
          cmd=$(tr '\0' ' ' < "/proc/$pid/cmdline" 2>/dev/null | grep -oE 'vitest[^ ]*|next-server|next start|dist/index.js|experimental-import-meta-resolve' | sed -n '1p')
          [ "$cmd" = "experimental-import-meta-resolve" ] && cmd="vitest-worker"
          echo "${n}x${cmd:-other}"
        done | sort | uniq -c | tr -s ' ' | tr '\n' ',')
    echo "$(date +%s) ${stats} ${breakdown}" >> "$OUT"
    sleep 1
  done
}

report() {
  echo "failed reads (excluded): $(wc -l < "$FAILED" 2>/dev/null || echo 0)"
  sed -n '1,3p' "$FAILED" 2>/dev/null
  if [ ! -s "$OUT" ]; then echo "no samples"; return; fi
  echo "samples: $(wc -l < "$OUT")"
  echo "max_connections: $(awk 'NR==1{print $5}' "$OUT")"
  awk '
    { t = $2 > t ? $2 : t; c = $3 > c ? $3 : c; a = $4 > a ? $4 : a; if ($3 >= 90) hi++ }
    END { print "peak total backends: " t; print "peak client backends: " c; print "peak active: " a; print "samples at >= 90 clients: " hi + 0 }
  ' "$OUT"
  echo "p50/p95 client backends: $(awk '{print $3}' "$OUT" | sort -n | awk '{a[NR]=$1} END{print a[int(NR*0.5)+1] "/" a[int(NR*0.95)+1]}')"
  echo "top 5 samples (epoch total clients active max breakdown[processes N x connections each]):"
  sort -k3 -n -r "$OUT" | sed -n '1,5p'
}

case "${1:-}" in
  start) nohup bash "$0" loop > /dev/null 2>&1 & ;;
  loop) sample_loop ;;
  report) report ;;
esac
exit 0
