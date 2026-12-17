import { Check, ChevronDown } from "@langfuse/icons";

import {
  DropdownMenu,
  type DropdownMenuItemDefinition,
} from "@/src/components/design-system/DropdownMenu/DropdownMenu";
import { AGENT_TOOL_MARKS } from "../../constants/agentToolMarks";
import { AGENT_TOOL_ORDER } from "../../constants/agentTools";
import { agentToolLink, type AgentToolLink } from "../../fns/agentToolLink";
import type { AgentTool } from "../../types";

type OpenInAgentButtonProps = {
  prompt: string;
  /** The tool picked last time in this browser; it takes the main half and the check in the menu. */
  rememberedTool: AgentTool | null;
  /** Opening a tool is the caller's: it follows the link and records the pick. */
  onOpenIn: (tool: AgentTool, href: string) => void;
  variant?: "secondary" | "primary";
};

/** Only the tools whose name doesn't already say where they open get a note. */
const NOTES: Partial<Record<AgentTool, string>> = {
  claudeCode: "In your terminal",
};

const VARIANT_CLASSES = {
  secondary: {
    container: "bg-secondary",
    half: "text-secondary-foreground hover:bg-secondary/60 focus-visible:ring-ring inline-flex h-7 items-center gap-1.5 text-sm transition-colors focus-visible:ring-2 focus-visible:ring-inset focus-visible:outline-none",
    divider: "bg-border my-1.5 w-px",
    iconColor: "foreground" as const,
  },
  primary: {
    container: "bg-primary text-primary-foreground",
    half: "text-primary-foreground hover:bg-primary/90 focus-visible:ring-foreground/20 inline-flex h-7 items-center gap-1.5 text-xs transition-colors focus-visible:ring-2 focus-visible:ring-inset focus-visible:outline-none",
    divider: "bg-primary-foreground/25 my-1.5 w-px",
    iconColor: "inherit" as const,
  },
};

/** A tool's row in the menu: it opens the tool, or says why it can't. */
function menuItem(
  link: AgentToolLink,
  rememberedTool: AgentTool | null,
  onOpenIn: OpenInAgentButtonProps["onOpenIn"],
): DropdownMenuItemDefinition {
  const lastUsed =
    link.tool === rememberedTool ? (
      <Check size="sm" color="muted" aria-label="Last used" />
    ) : undefined;
  const row = {
    id: link.tool,
    type: "item" as const,
    icon: AGENT_TOOL_MARKS[link.tool],
    title: link.name,
    badge: lastUsed,
  };
  if ("href" in link) {
    return {
      ...row,
      description: NOTES[link.tool],
      onClick: () => onOpenIn(link.tool, link.href),
    };
  }
  return {
    ...row,
    description: "Prompt too long",
    onClick: () => undefined,
    disabled: { reason: `The prompt is too long for ${link.name}.` },
  };
}

/** One joined control: the main half opens the tool used last in one click, the chevron lists every tool. */
export function OpenInAgentButton({
  prompt,
  rememberedTool,
  onOpenIn,
  variant = "secondary",
}: OpenInAgentButtonProps) {
  const styles = VARIANT_CLASSES[variant];
  const links = AGENT_TOOL_ORDER.map((tool) => agentToolLink(tool, prompt));
  const opens = links.filter(
    (link): link is Extract<AgentToolLink, { href: string }> => "href" in link,
  );
  const main = opens.find((link) => link.tool === rememberedTool) ?? opens[0];
  const MainMark = main ? AGENT_TOOL_MARKS[main.tool] : null;
  return (
    <span
      className={`${styles.container} inline-flex items-stretch overflow-hidden rounded-md`}
    >
      {main && MainMark ? (
        <button
          type="button"
          className={`${styles.half} rounded-l-md pr-2 pl-2`}
          onClick={() => onOpenIn(main.tool, main.href)}
        >
          <MainMark size="base" color={styles.iconColor} aria-hidden="true" />
          Open in {main.name}
        </button>
      ) : null}
      <span aria-hidden="true" className={styles.divider} />
      <DropdownMenu
        ariaLabel="Open in"
        placement="bottom-end"
        items={links.map((link) => menuItem(link, rememberedTool, onOpenIn))}
      >
        {({ getTriggerProps }) => (
          <button
            type="button"
            aria-label="Choose where to open the prompt"
            className={`${styles.half} rounded-r-md px-1.5`}
            {...getTriggerProps()}
          >
            <ChevronDown
              size="base"
              color={styles.iconColor}
              aria-hidden="true"
            />
          </button>
        )}
      </DropdownMenu>
    </span>
  );
}
