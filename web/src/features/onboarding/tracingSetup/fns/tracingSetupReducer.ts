import { CODING_AGENTS } from "../constants/codingAgents";
import type {
  CodingAgent,
  SetupPath,
  SetupProgress,
  TracingSetupAction,
  TracingSetupState,
} from "../types";

const NOTHING_DONE: Pick<SetupProgress, "done" | "via"> = {
  done: { prompt: false, install: false, env: false },
  via: { copied: false, openedInTool: false },
};

/** tracingSetupReducer moves the setup between its steps; side effects (keys, events, clipboard) belong to the caller. */
export function tracingSetupReducer(
  state: TracingSetupState,
  action: TracingSetupAction,
): TracingSetupState {
  if (state.step === "choice") {
    if (action.type !== "pickPath") return state;
    if (!state.previous)
      return {
        step: "setup",
        path: action.path,
        agent: "claudeCode",
        ...NOTHING_DONE,
      };
    // Back from the choice: the same path resumes, the other one is a switch.
    return tracingSetupReducer(
      { step: "setup", ...state.previous },
      { type: "switchPath", path: action.path },
    );
  }
  switch (action.type) {
    case "pickPath":
      return state;
    case "backToChoice":
      return {
        step: "choice",
        previous: {
          path: state.path,
          agent: state.agent,
          done: state.done,
          via: state.via,
        },
      };
    case "switchPath":
      if (action.path === state.path) return state;
      return {
        ...state,
        path: action.path,
        done: {
          prompt: false,
          install: false,
          env: state.done.env && !isKeysInInstall(action.path, state.agent),
        },
      };
    case "pickAgent":
      if (state.path !== "codingAgent" || action.agent === state.agent)
        return state;
      return {
        ...state,
        agent: action.agent,
        done: {
          ...state.done,
          install: false,
          env: state.done.env && !isKeysInInstall(state.path, action.agent),
        },
      };
    case "copyPrompt":
      return {
        ...state,
        done: { ...state.done, prompt: true },
        via: { ...state.via, copied: true },
      };
    case "openInTool":
      return {
        ...state,
        done: { ...state.done, prompt: true },
        via: { ...state.via, openedInTool: true },
      };
    case "copyInstall":
      if (state.path !== "codingAgent") return state;
      return { ...state, done: { ...state.done, install: true } };
    case "copyEnv": {
      // Claude Code and Cursor take the keys in their install command, so one copy does both steps.
      const isWithInstall = isKeysInInstall(state.path, state.agent);
      return {
        ...state,
        done: {
          ...state.done,
          env: true,
          install: state.done.install || isWithInstall,
        },
      };
    }
  }
}

/** Whether the keys come inside the agent's install command, so a keys copy in another format doesn't count. */
function isKeysInInstall(path: SetupPath, agent: CodingAgent): boolean {
  return (
    path === "codingAgent" && CODING_AGENTS[agent].keysTarget.kind === "command"
  );
}
