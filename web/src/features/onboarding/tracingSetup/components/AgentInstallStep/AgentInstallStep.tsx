import { InlineButton } from "@/src/components/design-system/InlineButton/InlineButton";
import { CODING_AGENTS } from "../../constants/codingAgents";
import { SAVED_SECRET_PLACEHOLDER } from "../../constants/placeholderKeys";
import { formatAgentKeys } from "../../fns/formatAgentKeys";
import { installCommand } from "../../fns/installCommand";
import type { CodingAgent, KeyValues } from "../../types";
import { CopyBlock } from "../CopyBlock/CopyBlock";

type AgentInstallStepProps = {
  agent: CodingAgent;
  /** Set when no key is made in this visit: a plugin that installs with its keys shows that install with a saved key's place. */
  savedKeyTemplate: KeyValues | null;
  onAfterCopy: () => void;
};

/** The picked agent's plugin install: its commands and each config file, every block with its own copy, then its guide. */
export function AgentInstallStep({
  agent,
  savedKeyTemplate,
  onAfterCopy,
}: AgentInstallStepProps) {
  const { name, install, docsHref, keysTarget } = CODING_AGENTS[agent];
  const isInstalledWithKeys = keysTarget.kind === "command";
  const command = shownInstall(agent, savedKeyTemplate);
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
      {isInstalledWithKeys && savedKeyTemplate ? (
        <p className="text-muted-foreground text-xs">
          Replace <code>{SAVED_SECRET_PLACEHOLDER}</code> with the secret key
          you saved.
        </p>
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

/** The install this step shows. A plugin that takes its keys on the command line installs with them: in the keys
 * step once a key is made in this visit, or here with a saved key's place. */
function shownInstall(agent: CodingAgent, template: KeyValues | null): string {
  if (CODING_AGENTS[agent].keysTarget.kind !== "command")
    return installCommand(agent);
  if (!template) return "";
  return `${installCommand(agent)}\n${formatAgentKeys(agent, template).code}`;
}
