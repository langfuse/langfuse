import { useEffect, useRef } from "react";

import { SkeletonText } from "@/src/components/design-system/SkeletonText/SkeletonText";
import { AppSteps } from "./components/AppSteps/AppSteps";
import { CodingAgentSteps } from "./components/CodingAgentSteps/CodingAgentSteps";
import { PathChoice } from "./components/PathChoice/PathChoice";
import { SetupSteps } from "./components/SetupSteps/SetupSteps";
import { INITIAL_TRACING_SETUP } from "./constants/initialTracingSetup";
import { setupHeading } from "./fns/setupHeading";
import type {
  ReadyTracingSetupProps,
  SetupStepsProps,
  TracingSetupProps,
} from "./types";

/** What both step lists take from the setup's props. */
const stepListProps = ({
  projectId,
  keys,
  baseUrl,
  keyHint,
  manageKeysHref,
  prompt,
  rememberedTool,
  actions,
}: ReadyTracingSetupProps): Pick<
  SetupStepsProps,
  | "projectId"
  | "keys"
  | "baseUrl"
  | "keyHint"
  | "manageKeysHref"
  | "prompt"
  | "rememberedTool"
  | "actions"
> => ({
  projectId,
  keys,
  baseUrl,
  keyHint,
  manageKeysHref,
  prompt,
  rememberedTool,
  actions,
});

/** The first tracing setup: pick what to trace, then a prompt, a guide or the plugin, then the keys. While loading, the choice in grey with the same layout and words, so nothing moves when it arrives. Pure; the connected file owns every effect. */
export function TracingSetup(props: TracingSetupProps) {
  const state = props.isLoading ? INITIAL_TRACING_SETUP : props.state;
  const heading = setupHeading(state);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const lastStep = useRef(state.step);
  // A pick swaps the cards for the steps, so focus follows to the title; never on a return to a setup already open.
  useEffect(() => {
    if (lastStep.current === "choice" && state.step === "setup")
      titleRef.current?.focus();
    lastStep.current = state.step;
  }, [state.step]);
  return (
    <section
      aria-busy={props.isLoading}
      aria-label={props.isLoading ? "Tracing setup" : undefined}
      aria-labelledby={props.isLoading ? undefined : "tracing-setup-title"}
      className="mx-auto flex w-full max-w-3xl flex-col gap-8 px-4 py-10 sm:px-6"
    >
      {props.isLoading ? (
        <span role="status" className="sr-only">
          Checking for traces…
        </span>
      ) : null}
      <header
        className={`flex flex-wrap justify-between gap-x-6 gap-y-4 ${heading.line ? "items-start" : "items-center"}`}
      >
        {/* a 20rem basis, so the steps wrap under the title before the title squeezes */}
        <div className="flex min-w-0 grow basis-80 flex-col gap-1.5">
          <h2
            ref={titleRef}
            id="tracing-setup-title"
            tabIndex={-1}
            className="text-2xl font-bold tracking-tight outline-none"
          >
            {props.isLoading ? (
              <SkeletonText text={heading.title} />
            ) : (
              heading.title
            )}
          </h2>
          {heading.line ? (
            <p className="text-muted-foreground text-base">
              {props.isLoading ? (
                <SkeletonText text={heading.line} />
              ) : (
                heading.line
              )}
            </p>
          ) : null}
        </div>
        {props.isLoading ? (
          <SetupSteps isLoading />
        ) : (
          <SetupSteps
            isLoading={false}
            current={state.step === "choice" ? 1 : 2}
            onBack={
              state.step === "setup" ? props.actions.onBackToChoice : undefined
            }
          />
        )}
      </header>
      {props.isLoading && <PathChoice isLoading />}
      {!props.isLoading && state.step === "choice" && (
        <PathChoice isLoading={false} onPick={props.actions.onPickPath} />
      )}
      {!props.isLoading && state.step === "setup" && state.path === "app" && (
        <AppSteps {...stepListProps(props)} progress={state} />
      )}
      {!props.isLoading &&
        state.step === "setup" &&
        state.path === "codingAgent" && (
          <CodingAgentSteps {...stepListProps(props)} progress={state} />
        )}
    </section>
  );
}
