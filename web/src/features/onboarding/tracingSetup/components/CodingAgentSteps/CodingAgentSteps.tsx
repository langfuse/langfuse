import { useState } from "react";

import { CODING_AGENTS } from "../../constants/codingAgents";
import { CODING_AGENTS_HREF } from "../../constants/guides";
import { SAVED_SECRET_PLACEHOLDER } from "../../constants/placeholderKeys";
import type { SetupStepsProps } from "../../types";
import { AgentChips } from "../AgentChips/AgentChips";
import { AgentInstallStep } from "../AgentInstallStep/AgentInstallStep";
import { keysStepDescription } from "../../fns/keysStepDescription";
import { KeysStep } from "../KeysStep/KeysStep";
import { SetupStep } from "../SetupStep/SetupStep";

/** The coding-agent path: pick the agent and install its plugin, then the keys in the plugin's own form. */
export function CodingAgentSteps({
  progress,
  actions,
  ...props
}: SetupStepsProps) {
  const [isSecretShown, setIsSecretShown] = useState(false);
  const { name, keysTarget, finish } = CODING_AGENTS[progress.agent];
  // No key is made in this visit, so a plugin that installs with its keys shows its install with a saved key's place.
  const isSavedKeyNeeded = ["existing", "noAccess", "error"].includes(
    props.keys.status,
  );
  const isInstalledWithKeys =
    keysTarget.kind === "command" && !isSavedKeyNeeded;
  return (
    <div>
      <SetupStep
        number={1}
        title={
          isInstalledWithKeys
            ? "Pick your agent"
            : "Pick your agent and install its plugin"
        }
        description="The plugin traces every session: each prompt, tool call and token."
        isDone={progress.done.install}
      >
        <div className="flex flex-col gap-4">
          <AgentChips
            agent={progress.agent}
            label="Coding agent"
            onPick={actions.onPickAgent}
            more={{
              href: CODING_AGENTS_HREF,
              onAfterClick: () =>
                actions.onAfterManualLinkClick("codingAgents"),
            }}
          />
          <AgentInstallStep
            agent={progress.agent}
            savedKeyTemplate={
              isSavedKeyNeeded
                ? {
                    publicKey: props.projectId,
                    secretKey: SAVED_SECRET_PLACEHOLDER,
                    baseUrl: props.baseUrl,
                  }
                : null
            }
            onAfterCopy={actions.onAfterCopyInstall}
          />
        </div>
      </SetupStep>
      <SetupStep
        number={2}
        title={
          keysTarget.kind === "command"
            ? `Install and connect ${name}`
            : `Add your keys to ${name}`
        }
        description={keysStepDescription(
          props.keys,
          props.keyHint,
          props.manageKeysHref,
        )}
        isDone={progress.done.env}
      >
        <KeysStep
          keys={props.keys}
          projectId={props.projectId}
          baseUrl={props.baseUrl}
          keyHint={props.keyHint}
          manageKeysHref={props.manageKeysHref}
          format={{ kind: "agent", agent: progress.agent }}
          isSecretShown={isSecretShown}
          onToggleSecret={() => setIsSecretShown(!isSecretShown)}
          onCreateKeys={actions.onCreateKeys}
          onRetryKeys={actions.onRetryKeys}
          onAfterCopy={actions.onAfterCopyKeys}
        />
      </SetupStep>
      <SetupStep
        number={3}
        title={finish.title}
        description={finish.line}
        isDone={false}
      />
    </div>
  );
}
