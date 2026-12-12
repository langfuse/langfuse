import type { GuideLink } from "./constants/guides";
import type { CodingAgent, SetupPath } from "./types";

// The tracing setup's step funnel. Metadata only: never a key, an address or the prompt's text.

/** Which of the three tracing pages showed the setup. */
export type SetupPageName = "traces" | "observations" | "events";

/** How the first-trace check answered after the setup showed early. */
export type EarlySetupOutcome = "table" | "noTraces" | "checkFailed";

/** Where the next step's click led: the evaluator gallery, or first a model connection the project lacks. */
export type NextStepLanding = "evaluatorGallery" | "modelConnection";

export type TracingSetupEventMap = {
  /** The setup showed before the first-trace check answered; "table" means it then gave way to the project's traces. */
  "onboarding:tracing_setup_early_resolved": {
    pageName: SetupPageName;
    outcome: EarlySetupOutcome;
    /** How long the check took, from its start to its answer. */
    checkMs: number;
  };
  "onboarding:tracing_setup_viewed": {
    /** null when this user can't read the project's keys. */
    hasApiKeys: boolean | null;
    pageName: SetupPageName;
  };
  "onboarding:tracing_path_selected": {
    setupPath: SetupPath;
    isSwitch: boolean;
  };
  "onboarding:tracing_api_key_create_clicked": {
    role: string;
    createTrigger: "pathPick" | "button";
  };
  "onboarding:tracing_agent_prompt_copy_clicked": {
    projectId: string;
    promptId: string;
    setupPath: SetupPath;
  };
  "onboarding:tracing_agent_install_copy_clicked": { codingAgent: CodingAgent };
  "onboarding:tracing_keys_copy_clicked": {
    copyScope: "all" | "row";
    keysFormat: "env" | CodingAgent;
    setupPath: SetupPath;
    /** The copied block also installs the plugin (Claude Code, Cursor). */
    hasInstallCommand: boolean;
  };
  "onboarding:tracing_manual_docs_link_clicked": {
    projectId: string;
    link: GuideLink;
  };
  "onboarding:tracing_first_trace_seen": {
    setupPath: SetupPath | null;
    hasCopiedPrompt: boolean;
    hasOpenedInTool: boolean;
    /** The table offers the next step pill with the received badge. */
    hasNextStep: boolean;
  };
  /** setupPath is null when the trace arrived before a path was picked. */
  "onboarding:tracing_next_step_clicked": {
    setupPath: SetupPath | null;
    landing: NextStepLanding;
  };
  "onboarding:tracing_next_step_dismissed": { setupPath: SetupPath | null };
  "onboarding:tracing_next_step_learn_more_clicked": {
    setupPath: SetupPath | null;
  };
};
