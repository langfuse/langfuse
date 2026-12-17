import { env } from "@/src/env.mjs";
import type { IconComponent } from "@langfuse/icons";
import { SiClaude, SiOpenai } from "@langfuse/icons/si";

import { imageMark } from "../fns/imageMark";
import type { AgentTool } from "../types";

// Files in public/ sit under the base path when one is set.
const AGENT_LOGOS = `${env.NEXT_PUBLIC_BASE_PATH ?? ""}/assets/agent-logos`;

/** Each tool's brand mark for the app; kept apart from the tool table, which the docs site copies as plain code. */
export const AGENT_TOOL_MARKS: Record<AgentTool, IconComponent> = {
  cursor: imageMark(`${AGENT_LOGOS}/cursor.png`, "CursorMark"),
  claudeCode: SiClaude,
  claudeDesktop: SiClaude,
  codex: SiOpenai,
};
