import type { ReactNode } from "react";
import { BookOpen, Circle } from "@langfuse/icons";

import { Badge } from "@/src/components/design-system/Badge/Badge";
import { Button } from "@/src/components/design-system/Button/Button";
import { InlineButton } from "@/src/components/design-system/InlineButton/InlineButton";
import { Spinner } from "@/src/components/design-system/Spinner/Spinner";
import { SplashScreen } from "@/src/components/ui/SplashScreen";
import { BlockHeader } from "@/src/features/onboarding/tracingSetup/components/BlockHeader/BlockHeader";
import { ManualSetupLine } from "@/src/features/onboarding/tracingSetup/components/ManualSetupLine/ManualSetupLine";
import { PromptActions } from "@/src/features/open-in-agent/components/PromptActions/PromptActions";
import { PromptStep } from "@/src/features/open-in-agent/components/PromptStep/PromptStep";
import type { AgentTool } from "@/src/features/open-in-agent/types";
import { useCopyToClipboard } from "@/src/hooks/useCopyToClipboard.pure";
import type { EmptyFeatureState, FeatureEntry } from "../../types";

type FeatureEmptyStateProps = {
  entry: FeatureEntry;
  state: EmptyFeatureState;
  /** The tracing page, where "Set up tracing" leads. */
  tracingHref: string;
  rememberedTool: AgentTool | null;
  /** Shown after a tool was opened, since the page can't tell whether it did. */
  isOpenInHintShown: boolean;
  actions: {
    onRetry: () => void;
    onOpenIn: (tool: AgentTool, href: string) => void;
    onAfterCopyPrompt: () => void;
    onAfterSetUpTracingClick: () => void;
    onAfterFollowGuideClick: () => void;
  };
};

/** A feature page with nothing to show yet: sends projects without traces to tracing setup, or shows the prompt to add the missing id once traces arrive. */
export function FeatureEmptyState({ state, ...props }: FeatureEmptyStateProps) {
  if (state.name === "error") {
    return <CheckFailed entry={props.entry} onRetry={props.actions.onRetry} />;
  }
  const hasTraces = state.name === "missingData";
  const heading = hasTraces
    ? { title: props.entry.title, line: props.entry.line }
    : props.entry.noTraces;
  return (
    // narrower than the splash's own frame, so the line and the prompt read in a few even lines
    <div className="mx-auto w-full max-w-3xl">
      <SplashScreen
        title={heading.title}
        description={
          <>
            {heading.line}{" "}
            <InlineButton text="Learn more" href={props.entry.docsHref} />
          </>
        }
        steps={[
          hasTraces
            ? {
                title: props.entry.addStepTitle,
                description: props.entry.addStepLine,
                content: <PromptBlock {...props} />,
              }
            : {
                title: "Send your first trace",
                description: props.entry.firstTraceLine,
                badge: (
                  <StepBadge>
                    <Badge
                      text="No traces yet"
                      color="outline"
                      leadingIcon={Circle}
                    />
                  </StepBadge>
                ),
                content: (
                  <div>
                    <Button
                      text="Set up tracing"
                      href={props.tracingHref}
                      onAnalyticsEvent={props.actions.onAfterSetUpTracingClick}
                    />
                  </div>
                ),
              },
          {
            title: props.entry.appearStepTitle,
            description: props.entry.appearStepLine,
            content: hasTraces ? (
              <p className="text-muted-foreground flex items-center gap-1.5 text-sm">
                <Spinner size="xs" variant="muted" />
                {props.entry.waitingText}
              </p>
            ) : undefined,
          },
        ]}
      />
    </div>
  );
}

/** One line, or the step's narrow header wraps the badge letter by letter. */
function StepBadge({ children }: { children: ReactNode }) {
  return <span className="shrink-0 whitespace-nowrap">{children}</span>;
}

function PromptBlock({
  entry,
  ...props
}: Pick<
  FeatureEmptyStateProps,
  "entry" | "rememberedTool" | "isOpenInHintShown" | "actions"
>) {
  const { copy, isCopied } = useCopyToClipboard();
  const prompt = entry.prompt.build({});
  // the tracing setup's prompt block: the header with its actions, the prompt, then its by-hand line
  return (
    <div className="flex flex-col gap-5 pt-2">
      <div className="flex flex-col gap-2">
        <BlockHeader label="Paste this prompt into your coding agent">
          <PromptActions
            prompt={prompt}
            isCopied={isCopied}
            rememberedTool={props.rememberedTool}
            onCopy={() => {
              copy(prompt)
                .then(props.actions.onAfterCopyPrompt)
                .catch(() => undefined);
            }}
            onOpenIn={props.actions.onOpenIn}
          />
        </BlockHeader>
        <PromptStep
          prompt={prompt}
          isOpenInHintShown={props.isOpenInHintShown}
        />
      </div>
      <ManualSetupLine
        question="Prefer to add it by hand?"
        links={[
          {
            text: entry.guideText,
            lead: { icon: BookOpen },
            href: entry.guideHref,
            onAfterClick: props.actions.onAfterFollowGuideClick,
          },
        ]}
      />
    </div>
  );
}

function CheckFailed({
  entry,
  onRetry,
}: {
  entry: FeatureEntry;
  onRetry: () => void;
}) {
  return (
    <section
      aria-labelledby="feature-empty-state-title"
      className="mx-auto flex w-full max-w-4xl flex-col gap-6 px-4 py-10 sm:px-6"
    >
      <header className="flex flex-col gap-1.5">
        <h2
          id="feature-empty-state-title"
          className="text-2xl font-bold tracking-tight"
        >
          {entry.errorTitle}
        </h2>
        <p className="text-muted-foreground text-base">
          The check didn&apos;t answer. Try again in a moment.
        </p>
      </header>
      <div>
        <Button text="Retry" variant="secondary" onClick={onRetry} />
      </div>
    </section>
  );
}
