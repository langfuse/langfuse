"""Harbor agent: Halo, the Langfuse in-app agent, driven the way the UI drives it.

agents: [{import_path: "mcp_bench_halo:HaloAgent"}] (this directory on PYTHONPATH)

Copies src/halo/runHalo.ts into the trial container and runs it with Node:
it signs in to the stack, starts a Halo run on the seeded project with the
task's prompt, waits for the worker and writes the conversation to
/logs/agent/trajectory.json, which the verifier grades.

Halo runs in the stack's worker with the model `up` configured, and
reaches the seeded project through the stack's own MCP endpoint, so the
task's MCP server config is not used here. `model_name` in the job config
only labels the results; keep it in sync with the stack's model.
"""

from __future__ import annotations

import json
import os
import shlex
import tempfile
from pathlib import Path

from harbor.agents.base import BaseAgent
from harbor.agents.installed.base import NonZeroAgentExitCodeError
from harbor.environments.base import BaseEnvironment
from harbor.models.agent.context import AgentContext

CLIENT = Path(__file__).resolve().parents[2] / "src" / "halo" / "runHalo.ts"
REMOTE_DIR = "/halo"
# Set by `bench` for the local stack; see haloTrialEnv() in src/stack.ts.
ENV = ("HALO_HOST", "HALO_EMAIL", "HALO_PASSWORD", "HALO_PROJECT_ID")
OPTIONAL_ENV = ("HALO_TRACES_PUBLIC_KEY", "HALO_TRACES_SECRET_KEY")


class HaloAgent(BaseAgent):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        # Halo reaches the same MCP endpoint and project through the stack, so
        # the task's server (and its auth header) is not passed to it.
        self.mcp_servers = []

    @staticmethod
    def name() -> str:
        return "halo"

    def version(self) -> str | None:
        # The Langfuse version is recorded in the trajectory's agent.version.
        return None

    async def setup(self, environment: BaseEnvironment) -> None:
        missing = [name for name in ENV if not os.environ.get(name)]
        if missing:
            raise ValueError(
                f"Halo needs {', '.join(missing)}; `bench` sets them for the local stack only."
            )
        await environment.exec(f"mkdir -p {REMOTE_DIR}")
        await environment.upload_file(CLIENT, f"{REMOTE_DIR}/runHalo.ts")

    async def run(
        self,
        instruction: str,
        environment: BaseEnvironment,
        context: AgentContext,
    ) -> None:
        with tempfile.NamedTemporaryFile("w", suffix=".md") as prompt:
            prompt.write(instruction)
            prompt.flush()
            await environment.upload_file(prompt.name, f"{REMOTE_DIR}/prompt.md")

        result = await environment.exec(
            " ".join(
                [
                    "node",
                    f"{REMOTE_DIR}/runHalo.ts",
                    "--prompt-file",
                    f"{REMOTE_DIR}/prompt.md",
                    "--out",
                    shlex.quote(str(self.environment_logs_dir)),
                ]
            ),
            env={
                name: os.environ[name]
                for name in ENV + OPTIONAL_ENV
                if os.environ.get(name)
            },
        )
        self.logs_dir.mkdir(parents=True, exist_ok=True)
        (self.logs_dir / "halo.txt").write_text(
            (result.stdout or "") + (result.stderr or "")
        )
        if result.return_code != 0:
            raise NonZeroAgentExitCodeError(
                f"runHalo.ts exited with {result.return_code}: {(result.stderr or '').strip()[-500:]}"
            )

    def populate_context_post_run(self, context: AgentContext) -> None:
        # Tokens and cost of the run, read by runHalo.ts from Halo's own trace.
        path = self.logs_dir / "trajectory.json"
        if not path.exists():
            return
        metrics = json.loads(path.read_text()).get("final_metrics") or {}
        context.n_input_tokens = metrics.get("total_prompt_tokens")
        context.n_cache_tokens = metrics.get("total_cached_tokens")
        context.n_output_tokens = metrics.get("total_completion_tokens")
        context.cost_usd = metrics.get("total_cost_usd")
