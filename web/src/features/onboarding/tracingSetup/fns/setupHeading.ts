import { CODING_AGENTS } from "../constants/codingAgents";
import type { TracingSetupState } from "../types";

/** setupHeading is the page's headline and subline for where the setup stands. */
export function setupHeading(state: TracingSetupState): {
  title: string;
  line: string;
} {
  if (state.step === "choice") {
    return {
      title: "Let's trace what your agents are doing",
      line: "Pick what to trace first, land your first trace within a few minutes.",
    };
  }
  if (state.path === "codingAgent") {
    return {
      title: `Trace your ${CODING_AGENTS[state.agent].name} sessions`,
      line:
        CODING_AGENTS[state.agent].keysTarget.kind === "form"
          ? "Connect a cloud environment to trace every session that runs there. No plugin required."
          : "Install its plugin and add your keys. Your next session shows up here.",
    };
  }
  return {
    title: "Add tracing to your app",
    line: "One prompt and your keys, then every LLM call shows up here.",
  };
}
