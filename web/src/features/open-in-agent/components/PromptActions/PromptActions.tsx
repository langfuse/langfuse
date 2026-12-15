import { Check, Copy } from "@langfuse/icons";

import { Button } from "@/src/components/design-system/Button/Button";
import type { AgentTool } from "../../types";
import { OpenInAgentButton } from "../OpenInAgentButton/OpenInAgentButton";

type PromptActionsProps = {
  prompt: string;
  isCopied: boolean;
  rememberedTool: AgentTool | null;
  onCopy: () => void;
  onOpenIn: (tool: AgentTool, href: string) => void;
};

/** A prompt's actions: Copy first, Open in beside it. */
export function PromptActions({
  prompt,
  isCopied,
  rememberedTool,
  onCopy,
  onOpenIn,
}: PromptActionsProps) {
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <OpenInAgentButton
        prompt={prompt}
        rememberedTool={rememberedTool}
        onOpenIn={onOpenIn}
      />
      <Button
        text={isCopied ? "Copied" : "Copy prompt"}
        icon={isCopied ? Check : Copy}
        size="sm"
        onClick={onCopy}
      />
    </div>
  );
}
