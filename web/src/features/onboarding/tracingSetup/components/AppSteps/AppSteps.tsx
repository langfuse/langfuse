import { BookOpen } from "@langfuse/icons";
import { useState } from "react";

import { PromptActions } from "@/src/features/open-in-agent/components/PromptActions/PromptActions";
import { PromptStep } from "@/src/features/open-in-agent/components/PromptStep/PromptStep";
import type { SetupStepsProps } from "../../types";
import { keysStepDescription } from "../../fns/keysStepDescription";
import { BlockHeader } from "../BlockHeader/BlockHeader";
import { KeysStep } from "../KeysStep/KeysStep";
import { GET_STARTED_HREF, INTEGRATIONS_HREF } from "../../constants/guides";
import { INTEGRATION_LOGOS } from "../../constants/integrationMarks";
import { ManualSetupLine } from "../ManualSetupLine/ManualSetupLine";
import { SetupStep } from "../SetupStep/SetupStep";

/** The app path: the prompt, with the by-hand links under it, then the keys in .env. */
export function AppSteps({ progress, actions, ...props }: SetupStepsProps) {
  const [isSecretShown, setIsSecretShown] = useState(false);
  return (
    <div>
      <SetupStep
        number={1}
        title="Hand this prompt to your coding agent"
        isDone={progress.done.prompt}
        description={[
          { type: "strong", text: "Recommended." },
          {
            type: "text",
            text: " Your preferred coding agent takes about a minute to get you set up.",
          },
        ]}
      >
        <div className="flex flex-col gap-5">
          <div className="flex flex-col gap-2">
            <BlockHeader label="Paste it into your coding agent">
              <PromptActions
                prompt={props.prompt}
                isCopied={progress.done.prompt && progress.via.copied}
                rememberedTool={props.rememberedTool}
                onCopy={actions.onCopyPrompt}
                onOpenIn={actions.onOpenIn}
              />
            </BlockHeader>
            <PromptStep
              prompt={props.prompt}
              isOpenInHintShown={
                progress.done.prompt && progress.via.openedInTool
              }
            />
          </div>
          <ManualSetupLine
            question="Prefer to set it up by hand?"
            links={[
              {
                text: "Read the guide",
                lead: { icon: BookOpen },
                href: GET_STARTED_HREF,
                onAfterClick: () => actions.onAfterManualLinkClick("docs"),
              },
              {
                text: "Browse 100+ integrations",
                lead: { marks: INTEGRATION_LOGOS.map(({ mark }) => mark) },
                href: INTEGRATIONS_HREF,
                onAfterClick: () =>
                  actions.onAfterManualLinkClick("integrations"),
              },
            ]}
          />
        </div>
      </SetupStep>
      <SetupStep
        number={2}
        title="Put your keys in .env"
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
          format={{ kind: "env" }}
          isSecretShown={isSecretShown}
          onToggleSecret={() => setIsSecretShown(!isSecretShown)}
          onCreateKeys={actions.onCreateKeys}
          onRetryKeys={actions.onRetryKeys}
          onAfterCopy={actions.onAfterCopyKeys}
        />
      </SetupStep>
      <SetupStep
        number={3}
        title="Run your app: traces will appear here"
        description="Once your app makes an LLM call, traces show up within seconds."
        isDone={false}
      />
    </div>
  );
}
