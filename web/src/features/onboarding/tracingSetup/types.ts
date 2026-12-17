import type { IconComponent } from "@langfuse/icons";

import type { AgentTool } from "@/src/features/open-in-agent/types";
import type { GuideLink } from "./constants/guides";

export type SetupPath = "app" | "codingAgent";
export type CodingAgent = "claudeCode" | "codex" | "cursor" | "openCode" | "pi";

export type ApiKeys = { publicKey: string; secretKey: string };

/** A key pair with the address it sends to: what every snippet is built from. */
export type KeyValues = ApiKeys & { baseUrl: string };

/** The project's keys as the setup sees them: a new key's secret is known only in the visit that made it. */
export type ProjectKeys =
  | { status: "loading" }
  | { status: "none" }
  | { status: "existing" }
  | { status: "creating" }
  | { status: "ready"; keys: ApiKeys }
  | { status: "noAccess" }
  /** The key list couldn't be read: never taken for "no keys", so nothing is created on a pick. */
  | { status: "error" };

export type SetupProgress = {
  path: SetupPath;
  agent: CodingAgent;
  done: { prompt: boolean; install: boolean; env: boolean };
  /** How the prompt left the page, for the first-trace event. */
  via: { copied: boolean; openedInTool: boolean };
};

export type TracingSetupState =
  /** A setup left for the choice keeps its progress, so picking the same path again resumes it. */
  | { step: "choice"; previous?: SetupProgress }
  | ({ step: "setup" } & SetupProgress);

export type TracingSetupAction =
  | { type: "pickPath"; path: SetupPath }
  | { type: "switchPath"; path: SetupPath }
  | { type: "backToChoice" }
  | { type: "pickAgent"; agent: CodingAgent }
  | { type: "copyPrompt" }
  | { type: "openInTool" }
  | { type: "copyInstall" }
  | { type: "copyEnv" };

export type CodeBlock = {
  code: string;
  language: "bash" | "json" | "toml";
  /** The file this block goes in; left out, the block is a command to run. */
  file?: string;
};

/** A brand's mark: an icon from the icon set, or a bundled image where the set has none. */
export type BrandMark =
  | { kind: "icon"; icon: IconComponent }
  | {
      kind: "image";
      src: string;
      /** A mark drawn on its own dark square fills the tile; a bare one sits inside it. */
      fill: "tile" | "inset";
      isDarkInk: boolean;
    };

type TracingSetupActions = {
  onPickPath: (path: SetupPath) => void;
  onBackToChoice: () => void;
  onPickAgent: (agent: CodingAgent) => void;
  onCopyPrompt: () => void;
  onOpenIn: (tool: AgentTool, href: string) => void;
  onAfterCopyInstall: () => void;
  /** "all" for the whole block, "row" for one key. */
  onAfterCopyKeys: (scope: "all" | "row") => void;
  onCreateKeys: () => void;
  /** Reads the key list again after a failed read. */
  onRetryKeys: () => void;
  onAfterManualLinkClick: (link: GuideLink) => void;
};

/** What the setup shows once it is known to be the screen to show. */
export type ReadyTracingSetupProps = {
  state: TracingSetupState;
  /** The project's id, which is also its public key. */
  projectId: string;
  keys: ProjectKeys;
  /** This instance's own address, as the SDKs and plugins need it. */
  baseUrl: string;
  /** The onboarding key's role, sentence and permissions, from the onboarding key helper. */
  keyHint: {
    roleName: string;
    sentence: string;
    tooltip: { label: string; text: string };
  };
  manageKeysHref: string;
  prompt: string;
  rememberedTool: AgentTool | null;
  actions: TracingSetupActions;
};

/** Loading stands in for the choice only, so it takes no state, keys or actions. */
export type TracingSetupProps =
  | { isLoading: true }
  | ({ isLoading: false } & ReadyTracingSetupProps);

/** What a step list gets: the setup's props with the state narrowed to the setup step. */
export type SetupStepsProps = Pick<
  ReadyTracingSetupProps,
  | "projectId"
  | "keys"
  | "baseUrl"
  | "keyHint"
  | "manageKeysHref"
  | "prompt"
  | "rememberedTool"
  | "actions"
> & {
  progress: SetupProgress;
};
