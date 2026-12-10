import type { ReactNode } from "react";
import { BookOpen, Check, Circle, Lock, Play } from "@langfuse/icons";

import { Badge } from "@/src/components/design-system/Badge/Badge";
import { Button } from "@/src/components/design-system/Button/Button";
import { InlineButton } from "@/src/components/design-system/InlineButton/InlineButton";
import { SplashScreen } from "@/src/components/ui/SplashScreen";
import { StatusBadge } from "@/src/components/ui/StatusBadge/StatusBadge";
import { BlockHeader } from "@/src/features/onboarding/tracingSetup/components/BlockHeader/BlockHeader";
import { ManualSetupLine } from "@/src/features/onboarding/tracingSetup/components/ManualSetupLine/ManualSetupLine";
import { PromptActions } from "@/src/features/open-in-agent/components/PromptActions/PromptActions";
import { PromptStep } from "@/src/features/open-in-agent/components/PromptStep/PromptStep";
import type { AgentTool } from "@/src/features/open-in-agent/types";
import { useCopyToClipboard } from "@/src/hooks/useCopyToClipboard";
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
    onAfterOpenDemoClick: () => void;
  };
};

type StepProps = Pick<
  FeatureEmptyStateProps,
  "entry" | "tracingHref" | "rememberedTool" | "isOpenInHintShown" | "actions"
>;

/** A feature page with nothing to show yet: the three steps to its first data, done, current or locked. Sessions and Users share it through their entries. */
export function FeatureEmptyState({ state, ...props }: FeatureEmptyStateProps) {
  if (state.name === "error") {
    return <CheckFailed entry={props.entry} onRetry={props.actions.onRetry} />;
  }
  const hasTraces = state.name === "missingData";
  return (
    // narrower than the splash's own frame, so the line and the prompt read in a few even lines
    <div className="mx-auto w-full max-w-3xl">
      <SplashScreen
        title={props.entry.title}
        description={
          <>
            {props.entry.line}{" "}
            <InlineButton text="Learn more" href={props.entry.docsHref} />
          </>
        }
        steps={[
          firstTraceStep(props, hasTraces),
          addIdStep(props, hasTraces),
          {
            title: props.entry.appearStepTitle,
            badge: hasTraces ? (
              <StepBadge>
                <StatusBadge type="waiting" />
              </StepBadge>
            ) : undefined,
          },
        ]}
      />
    </div>
  );
}

function firstTraceStep(props: StepProps, hasTraces: boolean) {
  return {
    title: "Send your first trace",
    description: props.entry.firstTraceLine,
    badge: (
      <StepBadge>
        {hasTraces ? (
          <Badge text="Done" color="success" leadingIcon={Check} />
        ) : (
          <Badge text="Not yet" color="outline" leadingIcon={Circle} />
        )}
      </StepBadge>
    ),
    content: hasTraces ? undefined : (
      <div>
        <Button
          text="Set up tracing"
          href={props.tracingHref}
          onAnalyticsEvent={props.actions.onAfterSetUpTracingClick}
        />
      </div>
    ),
  };
}

function addIdStep(props: StepProps, hasTraces: boolean) {
  return {
    title: props.entry.addStepTitle,
    description: props.entry.addStepLine,
    badge: hasTraces ? undefined : (
      <StepBadge>
        <Badge text="After step 1" color="outline" leadingIcon={Lock} />
      </StepBadge>
    ),
    content: (
      // locked until step 1 is done: shown, dimmed and out of reach
      <div inert={!hasTraces} className={hasTraces ? undefined : "opacity-50"}>
        <PromptBlock {...props} />
      </div>
    ),
  };
}

/** One line, or the step's narrow header wraps the badge letter by letter. */
function StepBadge({ children }: { children: ReactNode }) {
  return <span className="shrink-0 whitespace-nowrap">{children}</span>;
}

function PromptBlock({
  entry,
  ...props
}: Pick<
  StepProps,
  "entry" | "rememberedTool" | "isOpenInHintShown" | "actions"
>) {
  const { copy, isCopied } = useCopyToClipboard();
  const prompt = entry.prompt.build({});
  // the tracing setup's prompt block: the header with its actions, the prompt, then its by-hand line
  return (
    <div className="flex flex-col gap-5 pt-2">
      <div className="flex flex-col gap-2">
        <BlockHeader label="Paste it into your coding agent">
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
          {
            text: entry.demoText,
            lead: { icon: Play },
            href: entry.demoHref,
            onAfterClick: props.actions.onAfterOpenDemoClick,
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
        <h2 id="feature-empty-state-title" className="text-2xl tracking-tight">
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
