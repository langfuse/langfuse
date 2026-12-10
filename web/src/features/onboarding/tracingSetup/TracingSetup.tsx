import { useEffect, useRef } from "react";

import { AppSteps } from "./components/AppSteps/AppSteps";
import { CodingAgentSteps } from "./components/CodingAgentSteps/CodingAgentSteps";
import { PathChoice } from "./components/PathChoice/PathChoice";
import { SetupSteps } from "./components/SetupSteps/SetupSteps";
import { SwitchPathLine } from "./components/SwitchPathLine/SwitchPathLine";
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
      <header className="flex flex-wrap items-start justify-between gap-x-6 gap-y-4">
        {/* a 20rem basis, so the steps wrap under the title before the title squeezes */}
        <div className="flex min-w-0 grow basis-80 flex-col gap-1.5">
          <h2
            ref={titleRef}
            id="tracing-setup-title"
            tabIndex={-1}
            className="text-2xl tracking-tight outline-none"
          >
            {heading.title}
          </h2>
          <p className="text-muted-foreground text-base">{heading.line}</p>
        </div>
        <SetupSteps current={state.step === "choice" ? 1 : 2} />
      </header>
      {state.step === "choice" ? (
        <PathChoice onPick={props.actions.onPickPath} />
      ) : (
        <div className="flex flex-col gap-6">
          {state.path === "app" && <AppSteps {...props} progress={state} />}
          {state.path === "codingAgent" && (
            <CodingAgentSteps {...props} progress={state} />
          )}
          <SwitchPathLine
            path={state.path}
            onSwitchToApp={() => props.actions.onSwitchPath("app")}
            onSwitchToAgent={() => props.actions.onSwitchPath("codingAgent")}
          />
        </div>
      )}
    </section>
  );
}
