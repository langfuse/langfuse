import { env } from "@/src/env.mjs";
import type { IconComponent } from "@langfuse/icons";
import { SiClaude, SiOpenai } from "@langfuse/icons/si";

import { imageMark } from "@/src/features/open-in-agent/fns/imageMark";
import type { CodingAgent } from "../types";

// Files in public/ sit under the base path when one is set.
export const AGENT_LOGOS = `${env.NEXT_PUBLIC_BASE_PATH ?? ""}/assets/agent-logos`;

/** Each coding agent's mark as an icon, for design-system buttons, which take icons only. */
export const CODING_AGENT_ICONS: Record<CodingAgent, IconComponent> = {
  claudeCode: SiClaude,
  codex: SiOpenai,
  cursor: imageMark(`${AGENT_LOGOS}/cursor.png`, "CursorMark"),
  langdockCode: imageMark(`${AGENT_LOGOS}/langdock.svg`, "LangdockMark", true),
  openCode: imageMark(`${AGENT_LOGOS}/opencode.svg`, "OpenCodeMark"),
  pi: imageMark(`${AGENT_LOGOS}/pi.svg`, "PiMark", true),
};
