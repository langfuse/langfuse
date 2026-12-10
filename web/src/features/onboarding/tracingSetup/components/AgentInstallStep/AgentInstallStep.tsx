import { InlineButton } from "@/src/components/design-system/InlineButton/InlineButton";
import { CODING_AGENTS } from "../../constants/codingAgents";
import { installCommand } from "../../fns/installCommand";
import type { CodingAgent } from "../../types";
import { CopyBlock } from "../CopyBlock/CopyBlock";

type AgentInstallStepProps = {
  agent: CodingAgent;
  onAfterCopy: () => void;
};

/** The picked agent's plugin install: its commands and each config file, every block with its own copy, then its guide. */
export function AgentInstallStep({
  agent,
  onAfterCopy,
}: AgentInstallStepProps) {
  const { name, install, docsHref, keysTarget } = CODING_AGENTS[agent];
  // A plugin that takes its keys on the command line installs with them, in the keys step.
  const command = keysTarget.kind === "command" ? "" : installCommand(agent);
  const fileLabel = command ? "Turn it on in" : "Add it to";
  return (
    <div className="flex flex-col gap-4">
      {command ? (
        <CopyBlock
          label="Run in your terminal"
          copyLabel="Copy command"
          block={{ code: command, language: "bash" }}
          isCopyable
          onAfterCopy={onAfterCopy}
        />
      ) : null}
      {install.blocks.flatMap(({ file, ...block }) =>
        file
          ? [
              <CopyBlock
                key={file}
                label={fileLabel}
                file={file}
                copyLabel="Copy config"
                block={block}
                isCopyable
                onAfterCopy={onAfterCopy}
              />,
            ]
          : [],
      )}
      <p className="text-muted-foreground text-xs">
        Its guide has every step and where the keys go:{" "}
        <InlineButton text={`${name} guide`} href={docsHref} />
      </p>
    </div>
  );
}
