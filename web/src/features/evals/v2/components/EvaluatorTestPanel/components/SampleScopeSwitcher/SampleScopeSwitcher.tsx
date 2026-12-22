import { EvalTargetObject, isTranscriptEvalType } from "@langfuse/shared";
import { ChevronRight } from "@langfuse/icons";
import { useState, type ReactNode } from "react";

import { renderFilterIcon } from "@/src/components/ItemBadge";
import { FeatureReleaseStatus } from "@/src/components/design-system/FeatureReleaseStatus/FeatureReleaseStatus";
import { HoverCard } from "@/src/components/design-system/HoverCard/HoverCard";
import { Tabs } from "@/src/components/design-system/Tabs/Tabs";
import { useCanViewSessionEvals } from "@/src/features/evals/sessionEvalsAccess";
import type { EvaluatorTargetObject } from "@/src/features/evals/v2/store/evaluatorSetupStore/evaluatorSetupStore";
import { useEvaluatorSetupStore } from "@/src/features/evals/v2/store/evaluatorSetupStore/EvaluatorSetupStoreProvider";
import { cn } from "@/src/utils/tailwind";

const SCOPE_CAPTIONS = {
  [EvalTargetObject.EVENT]: "Evaluate one step",
  [EvalTargetObject.TRACE_TRANSCRIPT]: "Evaluate one turn",
  [EvalTargetObject.SESSION_TRANSCRIPT]: "Evaluate the whole conversation",
} satisfies Record<EvaluatorTargetObject, string>;

const DEMO_TURNS = [
  {
    question: "My headphones arrived broken.",
    tool: "lookup_order",
    answer: "Sorry about that. I found your order.",
  },
  {
    question: "Can I get a refund?",
    tool: "issue_refund",
    answer: "Done. $79 is on its way back.",
  },
  {
    question: "How long will it take?",
    tool: null,
    answer: "3 to 5 business days.",
  },
];

/** The turn that stands for one trace, and whose tool call stands for one observation. */
const SCOPED_TURN = 1;

const SCOPE_HIGHLIGHT =
  "bg-light-blue/50 outline-dark-blue/30 outline outline-1 -outline-offset-1";
const OUT_OF_SCOPE = "opacity-30";

/** A demo support conversation; the part the hovered or focused scope scores is highlighted. */
function ScopeConversationPreview({
  highlighted,
}: {
  highlighted: EvaluatorTargetObject;
}) {
  const session = highlighted === EvalTargetObject.SESSION_TRANSCRIPT;
  const trace = highlighted === EvalTargetObject.TRACE_TRANSCRIPT;
  const step = highlighted === EvalTargetObject.EVENT;
  return (
    <div className="flex w-80 flex-col gap-2 p-3 text-xs">
      <div className="flex items-baseline justify-between gap-2">
        <p className="text-sm font-bold">{SCOPE_CAPTIONS[highlighted]}</p>
        <span className="text-muted-foreground">Example</span>
      </div>
      <div
        aria-hidden="true"
        className={cn("flex flex-col rounded-md", session && SCOPE_HIGHLIGHT)}
      >
        {DEMO_TURNS.map((turn, index) => {
          const scoped = index === SCOPED_TURN;
          const turnInScope = session || (trace && scoped);
          const stepInScope = turnInScope || (step && scoped);
          return (
            <div
              key={turn.question}
              className={cn(
                "flex flex-col gap-1.5 rounded-md px-2 pt-2 pb-2.5",
                trace && scoped && SCOPE_HIGHLIGHT,
              )}
            >
              <div
                className={cn(
                  "flex items-center gap-1.5",
                  !turnInScope && OUT_OF_SCOPE,
                )}
              >
                <span className="bg-foreground/5 text-muted-foreground flex h-4 min-w-4 items-center justify-center rounded-sm px-1 font-mono text-[10px]">
                  {index + 1}
                </span>
                <span className="border-foreground/10 min-w-0 flex-1 border-t border-dashed" />
              </div>
              <p
                className={cn(
                  "bg-light-blue text-foreground/80 max-w-[82%] self-end rounded-md px-2.5 py-1",
                  !turnInScope && OUT_OF_SCOPE,
                )}
              >
                {turn.question}
              </p>
              {turn.tool ? (
                <div
                  className={cn(
                    "-ml-0.5 flex items-center gap-1.5 self-start rounded-sm px-1.5 py-px",
                    step && scoped && SCOPE_HIGHLIGHT,
                    !stepInScope && OUT_OF_SCOPE,
                  )}
                >
                  {renderFilterIcon("TOOL")}
                  <span>{turn.tool}</span>
                  <span className="text-muted-foreground flex">
                    <ChevronRight size="sm" />
                  </span>
                </div>
              ) : null}
              <p
                className={cn(
                  "bg-foreground/5 text-foreground/80 max-w-[82%] self-start rounded-md px-2.5 py-1",
                  !turnInScope && OUT_OF_SCOPE,
                )}
              >
                {turn.answer}
              </p>
            </div>
          );
        })}
      </div>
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
            openDelay={100}
            onOpenChange={(open) => {
              if (!open) setHighlightedScope(null);
            }}
            content={
              <ScopeConversationPreview
                highlighted={highlightedScope ?? targetObject}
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
