"""Harbor job plugin: the Langfuse plugin, plus a user and a session per trace.

harbor run ... --plugin mcp_bench_langfuse:McpBenchLangfusePlugin (on PYTHONPATH)

Every trace of a job gets the job name as its user id, and `<job>/<task>` as its
session id (the task without its `mcp-bench/` prefix), so in Langfuse a run is
one user and each question in it, with all its samples, is one session.
Traces and scores go to the `mcp-bench` environment instead of the plugin's
`sdk-experiment`, which Langfuse hides from its trace, session and user views
by default. Options and credentials are the Langfuse plugin's.
"""

from __future__ import annotations

from harbor_langfuse.export import _attr, _set
from harbor_langfuse.plugin import LangfusePlugin


ENVIRONMENT = "mcp-bench"


class McpBenchLangfusePlugin(LangfusePlugin):
    def __init__(self, **kwargs):
        super().__init__(**kwargs)
        send_spans = self._client.send_spans
        score = self._client.score

        def send_with_ids(resource_spans) -> None:
            spans = [s for ss in resource_spans.scope_spans for s in ss.spans]
            root = next((s for s in spans if not s.parent_span_id), None)
            task = (_attr(root, "langfuse.trace.name") if root else None) or "unknown"
            task = task.rsplit("/", 1)[-1]
            for span in spans:
                _set(span, "langfuse.user.id", self._job_name)
                _set(span, "langfuse.session.id", f"{self._job_name}/{task}")
                _set(span, "langfuse.environment", ENVIRONMENT)
            send_spans(resource_spans)

        def score_in_environment(body: dict):
            # Run-level scores (datasetRunId) carry no environment.
            if "environment" in body:
                body = {**body, "environment": ENVIRONMENT}
            return score(body)

        self._client.send_spans = send_with_ids
        self._client.score = score_in_environment
