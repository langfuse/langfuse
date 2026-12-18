import { cva } from "class-variance-authority";
import { Check, ChevronDown, type IconComponent } from "@langfuse/icons";

import {
  DropdownMenu,
  type DropdownMenuItemDefinition,
} from "../DropdownMenu/DropdownMenu.pure";
import { ClaudeMark } from "../internal/ClaudeMark/ClaudeMark.pure";
import { CursorMark } from "../internal/CursorMark/CursorMark.pure";
import { OpenAiMark } from "../internal/OpenAiMark/OpenAiMark.pure";
import {
  AGENT_TOOL_ORDER,
  isAgentTool,
  type AgentTool,
} from "./OpenInAgentButton.constants.pure";
import {
  buildAgentToolLink,
  type AgentToolLink,
} from "./fns/buildAgentToolLink.pure";

export { isAgentTool, type AgentTool };

const AGENT_TOOL_MARKS: Record<AgentTool, IconComponent> = {
  cursor: CursorMark,
  claudeCode: ClaudeMark,
  claudeDesktop: ClaudeMark,
  codex: OpenAiMark,
};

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

const containerVariants = cva(
  "inline-flex items-stretch overflow-hidden rounded-md",
  {
    variants: {
      variant: {
        secondary: "bg-secondary",
        primary: "bg-primary text-primary-foreground",
      },
    },
    defaultVariants: {
      variant: "secondary",
    },
  },
);

const halfVariants = cva(
  "inline-flex h-7 items-center gap-1.5 transition-colors focus-visible:ring-2 focus-visible:ring-inset focus-visible:outline-none",
  {
    variants: {
      variant: {
        secondary:
          "text-secondary-foreground hover:bg-secondary/60 focus-visible:ring-ring text-sm",
        primary:
          "text-primary-foreground hover:bg-primary/90 focus-visible:ring-foreground/20 text-xs",
      },
    },
    defaultVariants: {
      variant: "secondary",
    },
  },
);

const dividerVariants = cva("w-px mask-y-from-50%", {
  variants: {
    variant: {
      secondary: "bg-border",
      primary: "bg-primary-foreground/25",
    },
  },
  defaultVariants: {
    variant: "secondary",
  },
});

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
  const iconColor = variant === "primary" ? "inherit" : "foreground";
  const links = AGENT_TOOL_ORDER.map((tool) =>
    buildAgentToolLink(tool, prompt),
  );
  const opens = links.filter(
    (link): link is Extract<AgentToolLink, { href: string }> => "href" in link,
  );
  const main = opens.find((link) => link.tool === rememberedTool) ?? opens[0];
  const MainMark = main ? AGENT_TOOL_MARKS[main.tool] : null;
  return (
    <span className={containerVariants({ variant })}>
      {main && MainMark ? (
        <button
          type="button"
          className={`${halfVariants({ variant })} rounded-l-md pr-2 pl-2`}
          onClick={() => onOpenIn(main.tool, main.href)}
        >
          <MainMark size="base" color={iconColor} aria-hidden="true" />
          Open in {main.name}
        </button>
      ) : null}
      <span aria-hidden="true" className={dividerVariants({ variant })} />
      <DropdownMenu
        ariaLabel="Open in"
        placement="bottom-end"
        items={links.map((link) => menuItem(link, rememberedTool, onOpenIn))}
      >
        {({ getTriggerProps }) => (
          <button
            type="button"
            aria-label="Choose where to open the prompt"
            className={`${halfVariants({ variant })} rounded-r-md px-1.5`}
            {...getTriggerProps()}
          >
            <ChevronDown size="base" color={iconColor} aria-hidden="true" />
          </button>
        )}
      </DropdownMenu>
    </span>
  );
}
