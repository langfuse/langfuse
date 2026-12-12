import type { RowLogo } from "../components/LogoRow/LogoRow";
import { CODING_AGENT_ORDER, CODING_AGENTS } from "./codingAgents";
import { INTEGRATION_LOGOS } from "./integrationMarks";

export type PathCardCopy = {
  title: string;
  line: string;
  logos: RowLogo[];
  count: string;
  detail: string;
  action: string;
};

/** The two cards of the setup's first step; the skeleton draws the same words, so it wraps as they do. */
export const APP_CARD: PathCardCopy = {
  title: "Trace your app",
  line: "See every step your agent or workflow takes. Tool calls, generations, including cost and latency.",
  logos: INTEGRATION_LOGOS,
  count: "100+ integrations",
  detail: "SDKs and frameworks",
  action: "Set up tracing",
};

export const CODING_AGENT_CARD: PathCardCopy = {
  title: "Trace your coding agent",
  line: "See every prompt, tool call and token of your Claude Code, Codex, Cursor, OpenCode or Pi sessions.",
  logos: CODING_AGENT_ORDER.map((id) => ({
    name: CODING_AGENTS[id].name,
    mark: CODING_AGENTS[id].mark,
  })),
  count: `${CODING_AGENT_ORDER.length} coding agents`,
  detail: "from Claude Code to Pi",
  action: "Set up your agent",
};
