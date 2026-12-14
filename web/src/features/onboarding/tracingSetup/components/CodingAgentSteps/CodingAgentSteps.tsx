import { InlineButton } from "@/src/components/design-system/InlineButton/InlineButton";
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

/** The coding-agent path: pick the agent, then connect it using its native form or plugin. */
export function CodingAgentSteps({
  progress,
  actions,
  ...props
}: SetupStepsProps) {
  const [isSecretShown, setIsSecretShown] = useState(false);
  const { agent } = progress;
  const native = agent === "langdockCode";
  const { name, keysTarget, finish, docsHref } = CODING_AGENTS[agent];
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
          native || isInstalledWithKeys
            ? "Pick your agent"
            : "Pick your agent and install its plugin"
        }
        description={
          native
            ? "Anyone with access to this project can see session messages, reasoning, tool calls and Langdock user IDs."
            : "The plugin traces every session: each prompt, tool call and token."
        }
        isDone={native || progress.done.install}
      >
        <div className="flex flex-col gap-4">
          <AgentChips
            agent={agent}
            label="Coding agent"
            onPick={actions.onPickAgent}
            more={{
              href: CODING_AGENTS_HREF,
              onAfterClick: () =>
                actions.onAfterManualLinkClick("codingAgents"),
            }}
          />
          {native ? (
            <p className="text-muted-foreground text-sm">
              As a Langdock workspace admin, choose Runs on → Manage
              environments in Code. Open an environment you can edit and select
              Turn on tracing.{" "}
              <InlineButton text="Langdock Code guide" href={docsHref} />
            </p>
          ) : (
            <AgentInstallStep
              agent={agent}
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
          )}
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
          format={native ? { kind: "form" } : { kind: "agent", agent }}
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
