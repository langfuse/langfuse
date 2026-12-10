#!/bin/sh
# Runs in its own container after the agent has stopped. Grades the agent's
# final JSON answer against /tests/expected.json and writes reward.json.
mkdir -p /logs/verifier
node --import tsx /app/src/container.ts verify \
  --expected /tests/expected.json \
  --agent-logs /logs/agent \
  --out /logs/verifier \
  || echo '{"correct": 0, "verifier_error": 1}' > /logs/verifier/reward.json
