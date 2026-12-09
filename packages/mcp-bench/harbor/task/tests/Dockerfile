# Verifier: the mcp-bench runtime image (experiments and grader) plus this
# task's answer key. Never enters the agent's container.
FROM mcp-bench/runtime:local
COPY . /tests/
RUN chmod +x /tests/test.sh
