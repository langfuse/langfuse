#!/usr/bin/env bash
set -euo pipefail

image="${1:?Usage: bash scripts/smoke-image.sh IMAGE}"
container="$(docker run -d --read-only --cap-drop ALL --security-opt no-new-privileges \
  -e LANGFUSE_AI_GATEWAY_CONNECTION_DRAIN_TIMEOUT_SECONDS=2 \
  -e LANGFUSE_AI_GATEWAY_WEB_URL=https://web.example \
  -e LANGFUSE_AI_GATEWAY_SERVICE_KEY=smoke-test-service-key -p 127.0.0.1::8080 "$image")"
fips_container=""
cleanup() {
  docker logs "$container" || true
  docker rm -f "$container" >/dev/null || true
  if [[ -n "$fips_container" ]]; then
    docker logs "$fips_container" || true
    docker rm -f "$fips_container" >/dev/null || true
  fi
}
trap cleanup EXIT
port="$(docker port "$container" 8080/tcp)"
for route in health ready; do
  # Docker's port proxy can accept and then reset connections until the
  # gateway listens, which --retry-connrefused alone does not retry.
  body="$(curl --fail --silent --show-error --retry 20 --retry-all-errors \
    --retry-delay 1 --max-time 2 "http://$port/$route")"
  case "$route:$body" in
    'health:{"status":"ok"}'|'ready:{"status":"ready"}') ;;
    *) echo "Unexpected probe response: $route" >&2; exit 1 ;;
  esac
done
docker exec "$container" sh -c 'wget -qO /dev/null http://localhost:8080/health || exit 1'
[[ "$(docker exec "$container" id -u)" != 0 ]]
docker exec "$container" test -s /usr/share/licenses/ai-gateway/THIRD_PARTY_LICENSES.txt
[[ "$(curl --silent --output /dev/null --write-out '%{http_code}' \
  --max-time 2 -X POST "http://$port/openai/v1/responses")" == 401 ]]
docker stop --time 5 "$container" >/dev/null
[[ "$(docker inspect --format '{{.State.ExitCode}}' "$container")" == 0 ]]
# Piping docker logs into grep -q fails under pipefail when grep exits before
# docker logs finishes writing (SIGPIPE, exit 141).
logs="$(docker logs "$container" 2>&1)"
grep -q 'gateway draining' <<<"$logs"
grep -q 'gateway stopped' <<<"$logs"

fips_container="$(docker run -d --read-only --cap-drop ALL --security-opt no-new-privileges \
  -e LANGFUSE_REQUIRE_FIPS=true \
  -e LANGFUSE_AI_GATEWAY_CONNECTION_DRAIN_TIMEOUT_SECONDS=2 \
  -e LANGFUSE_AI_GATEWAY_WEB_URL=https://web.example \
  -e LANGFUSE_AI_GATEWAY_SERVICE_KEY=smoke-test-service-key -p 127.0.0.1::8080 "$image")"
fips_port="$(docker port "$fips_container" 8080/tcp)"
fips_body="$(curl --fail --silent --show-error --retry 20 --retry-all-errors \
  --retry-delay 1 --max-time 2 "http://$fips_port/ready")"
[[ "$fips_body" == '{"status":"ready"}' ]]
docker stop --time 5 "$fips_container" >/dev/null
[[ "$(docker inspect --format '{{.State.ExitCode}}' "$fips_container")" == 0 ]]

printf '%s\n' 'Image smoke: non-root, license notices, probes, ECS health command, unauthenticated inference, SIGTERM, FIPS mode passed'
