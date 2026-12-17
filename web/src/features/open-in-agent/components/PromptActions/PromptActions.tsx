import { Check, Copy } from "@langfuse/icons";

import { Button } from "@/src/components/design-system/Button/Button";
import type { AgentTool } from "../../types";
import { OpenInAgentButton } from "@/src/components/design-system/OpenInAgentButton/OpenInAgentButton";

type PromptActionsProps = {
  prompt: string;
  isCopied: boolean;
  rememberedTool: AgentTool | null;
  onCopy: () => void;
  onOpenIn: (tool: AgentTool, href: string) => void;
  primaryAction?: "copy" | "openIn";
};

/** A prompt's actions: Open in beside Copy. */
export function PromptActions({
  prompt,
  isCopied,
  rememberedTool,
  onCopy,
  onOpenIn,
  primaryAction = "copy",
}: PromptActionsProps) {
  const isOpenInPrimary = primaryAction === "openIn";

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <OpenInAgentButton
        prompt={prompt}
        rememberedTool={rememberedTool}
        onOpenIn={onOpenIn}
        variant={isOpenInPrimary ? "primary" : "secondary"}
      />
      <Button
        text={isCopied ? "Copied" : "Copy prompt"}
        icon={isCopied ? Check : Copy}
        variant={isOpenInPrimary ? "outline" : "primary"}
        size="sm"
        onClick={onCopy}
      />
    </div>
  );
}
