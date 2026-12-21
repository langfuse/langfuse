import { EvalTargetObject, isTranscriptEvalType } from "@langfuse/shared";
import { Check } from "@langfuse/icons";
import { useState, type ReactNode } from "react";

import { FeatureReleaseStatus } from "@/src/components/design-system/FeatureReleaseStatus/FeatureReleaseStatus";
import { HoverCard } from "@/src/components/design-system/HoverCard/HoverCard";
import { Tabs } from "@/src/components/design-system/Tabs/Tabs";
import { useCanViewSessionEvals } from "@/src/features/evals/sessionEvalsAccess";
import type { EvaluatorTargetObject } from "@/src/features/evals/v2/store/evaluatorSetupStore/evaluatorSetupStore";
import { useEvaluatorSetupStore } from "@/src/features/evals/v2/store/evaluatorSetupStore/EvaluatorSetupStoreProvider";
import { cn } from "@/src/utils/tailwind";

const SCOPE_CARDS = [
  {
    value: EvalTargetObject.EVENT,
    title: "Observations",
    description:
      "Score individual spans such as LLM calls, tool calls, or retrievals. Best for single-step quality, tool arguments, or prompt checks.",
  },
  {
    value: EvalTargetObject.TRACE_TRANSCRIPT,
    title: "Traces",
    description:
      "Score one complete turn or request end-to-end as a transcript. Best for single-turn accuracy, groundedness, or hallucination.",
  },
  {
    value: EvalTargetObject.SESSION_TRANSCRIPT,
    title: "Sessions",
    description:
      "Score an entire multi-turn conversation across traces. Best for goal completion, user frustration, or multi-turn drift.",
  },
] as const;

/** A session of three traces with nested spans; the scoped part is drawn in the accent color. */
function ScopeSchematic({ scope }: { scope: EvaluatorTargetObject }) {
  const tone = (on: boolean) =>
    on ? "fill-primary" : "fill-muted-foreground/25";
  const session = scope === EvalTargetObject.SESSION_TRANSCRIPT;
  const traceRows = [0, 1, 2];
  return (
    <svg viewBox="0 0 120 52" className="h-13 w-full" aria-hidden="true">
      <rect
        x="1"
        y="1"
        width="118"
        height="50"
        rx="4"
        className={cn(
          "fill-none",
          session ? "stroke-primary" : "stroke-muted-foreground/30",
        )}
        strokeWidth="1.5"
      />
      {traceRows.map((row) => {
        const y = 7 + row * 15;
        const traceOn =
          session || (scope === EvalTargetObject.TRACE_TRANSCRIPT && row === 1);
        const spanOn = scope === EvalTargetObject.EVENT && row === 1;
        return (
          <g key={row}>
            <rect
              x={8 + row * 8}
              y={y}
              width="56"
              height="4"
              rx="1"
              className={tone(traceOn)}
            />
            <rect
              x={16 + row * 8}
              y={y + 6}
              width="34"
              height="3"
              rx="1"
              className={tone(traceOn || spanOn)}
            />
            <rect
              x={54 + row * 8}
              y={y + 6}
              width="22"
              height="3"
              rx="1"
              className={tone(traceOn)}
            />
          </g>
        );
      })}
    </svg>
  );
}

/** The scopes offered by the tabs side by side, with the hovered or focused scope highlighted. */
function ScopeComparisonCards({
  highlighted,
  traceAvailable,
  sessionsAvailable,
  onSelect,
}: {
  highlighted: EvaluatorTargetObject;
  traceAvailable: boolean;
  sessionsAvailable: boolean;
  onSelect: (targetObject: EvaluatorTargetObject) => void;
}) {
  const cards = SCOPE_CARDS.filter(
    (card) =>
      sessionsAvailable || card.value !== EvalTargetObject.SESSION_TRANSCRIPT,
  );
  return (
    <div className="flex w-[42rem] gap-2 p-2">
      {cards.map((card) => {
        const active = card.value === highlighted;
        const disabled =
          card.value !== EvalTargetObject.EVENT && !traceAvailable;
        return (
          <button
            key={card.value}
            type="button"
            disabled={disabled}
            onClick={() => onSelect(card.value)}
            className={cn(
              "ring-offset-background focus-visible:ring-ring flex min-w-0 flex-1 flex-col gap-2 rounded-md border p-3 text-left transition-colors focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:outline-hidden",
              active
                ? "border-primary bg-primary/5"
                : "enabled:hover:bg-muted/50",
              disabled && "cursor-not-allowed opacity-50",
            )}
          >
            <span className="flex items-center justify-between gap-2 text-sm font-bold">
              {card.title}
              {active ? (
                <span className="text-primary flex">
                  <Check size="sm" aria-hidden="true" />
                </span>
              ) : null}
            </span>
            <span className="text-muted-foreground text-xs">
              {card.description}
            </span>
            <span className="mt-auto pt-1">
              <ScopeSchematic scope={card.value} />
            </span>
          </button>
        );
      })}
    </div>
  );
}

/**
 * Reports pointer and keyboard focus on one scope tab. It wraps the trigger
 * because a disabled trigger takes no pointer events.
 */
function ScopeTabHighlight({
  scope,
  onHighlight,
  children,
}: {
  scope: EvaluatorTargetObject;
  onHighlight: (scope: EvaluatorTargetObject) => void;
  children: ReactNode;
}) {
  return (
    <span
      className="h-full"
      onPointerEnter={() => onHighlight(scope)}
      onFocus={() => onHighlight(scope)}
    >
      {children}
    </span>
  );
}

export function SampleScopeSwitcher({
  projectId,
  onTargetObjectChange,
}: {
  projectId: string;
  onTargetObjectChange: (targetObject: EvaluatorTargetObject) => void;
}) {
  const targetObject = useEvaluatorSetupStore((state) => state.targetObject);
  const traceAvailable = useEvaluatorSetupStore((state) =>
    isTranscriptEvalType(state.type),
  );
  const sessionEvalsAvailable = useCanViewSessionEvals(projectId);
  const sessionsAvailable = traceAvailable && sessionEvalsAvailable;
  const [highlightedScope, setHighlightedScope] =
    useState<EvaluatorTargetObject | null>(null);

  return (
    <div className="flex min-w-0 flex-1 items-baseline gap-3">
      <h2 className="text-base font-bold whitespace-nowrap">Evaluate</h2>
      <div className="min-w-0">
        <Tabs
          value={targetObject}
          onValueChange={(value) =>
            onTargetObjectChange(
              value === EvalTargetObject.TRACE_TRANSCRIPT ||
                value === EvalTargetObject.SESSION_TRANSCRIPT
                ? value
                : EvalTargetObject.EVENT,
            )
          }
        >
          <HoverCard
            openDelay={300}
            onOpenChange={(open) => {
              if (!open) setHighlightedScope(null);
            }}
            content={
              <ScopeComparisonCards
                highlighted={highlightedScope ?? targetObject}
                traceAvailable={traceAvailable}
                sessionsAvailable={sessionsAvailable}
                onSelect={onTargetObjectChange}
              />
            }
          >
            {({ getTriggerProps }) => (
              <span {...getTriggerProps()} className="inline-flex">
                <Tabs.List variant="inset" size="md" aria-label="Evaluate">
                  <ScopeTabHighlight
                    scope={EvalTargetObject.EVENT}
                    onHighlight={setHighlightedScope}
                  >
                    <Tabs.Trigger
                      value={EvalTargetObject.EVENT}
                      label="Observations"
                    />
                  </ScopeTabHighlight>
                  <ScopeTabHighlight
                    scope={EvalTargetObject.TRACE_TRANSCRIPT}
                    onHighlight={setHighlightedScope}
                  >
                    {traceAvailable ? (
                      <Tabs.Trigger
                        value={EvalTargetObject.TRACE_TRANSCRIPT}
                        label="Traces"
                        releaseStatus="beta"
                      />
                    ) : (
                      <Tabs.Trigger
                        value={EvalTargetObject.TRACE_TRANSCRIPT}
                        disabled
                        title="Coming soon"
                      >
                        {/* The line height of a labelled tab, so both labels share a baseline. */}
                        <span className="leading-normal">Traces</span>
                        <FeatureReleaseStatus status="coming-soon" />
                      </Tabs.Trigger>
                    )}
                  </ScopeTabHighlight>
                  {sessionsAvailable ? (
                    <ScopeTabHighlight
                      scope={EvalTargetObject.SESSION_TRANSCRIPT}
                      onHighlight={setHighlightedScope}
                    >
                      <Tabs.Trigger
                        value={EvalTargetObject.SESSION_TRANSCRIPT}
                        label="Sessions"
                        releaseStatus="beta"
                      />
                    </ScopeTabHighlight>
                  ) : null}
                </Tabs.List>
              </span>
            )}
          </HoverCard>
        </Tabs>
      </div>
    </div>
  );
}
