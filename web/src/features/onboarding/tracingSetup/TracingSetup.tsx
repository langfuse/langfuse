import { useEffect, useRef } from "react";

import { AppSteps } from "./components/AppSteps/AppSteps";
import { CodingAgentSteps } from "./components/CodingAgentSteps/CodingAgentSteps";
import { PathChoice } from "./components/PathChoice/PathChoice";
import { SetupSteps } from "./components/SetupSteps/SetupSteps";
import { setupHeading } from "./fns/setupHeading";
import type { TracingSetupProps } from "./types";

/** The first tracing setup: pick what to trace, then a prompt, a guide or the plugin, then the keys. Pure; the connected file owns every effect. */
export function TracingSetup({ state, ...props }: TracingSetupProps) {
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
      aria-labelledby="tracing-setup-title"
      className="mx-auto flex w-full max-w-3xl flex-col gap-8 px-4 py-10 sm:px-6"
    >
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
            {heading.title}
          </h2>
          {heading.line ? (
            <p className="text-muted-foreground text-base">{heading.line}</p>
          ) : null}
        </div>
        <SetupSteps
          current={state.step === "choice" ? 1 : 2}
          onBack={
            state.step === "setup" ? props.actions.onBackToChoice : undefined
          }
        />
      </header>
      {state.step === "choice" && (
        <PathChoice onPick={props.actions.onPickPath} />
      )}
      {state.step === "setup" && state.path === "app" && (
        <AppSteps {...props} progress={state} />
      )}
      {state.step === "setup" && state.path === "codingAgent" && (
        <CodingAgentSteps {...props} progress={state} />
      )}
    </section>
  );
}
