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

/** Bar widths standing in for the words of each message; the conversation is a placeholder. */
const DEMO_TURNS = [
  {
    question: ["w-18", "w-10", "w-10"],
    tool: "w-17",
    answer: ["w-16", "w-10", "w-14", "w-8"],
  },
  {
    question: ["w-12", "w-12"],
    tool: "w-17",
    answer: ["w-12", "w-12", "w-12"],
  },
  {
    question: ["w-11", "w-10", "w-7"],
    tool: null,
    answer: ["w-8", "w-11", "w-7"],
  },
];

/** The turn that stands for one trace, and whose tool call stands for one observation. */
const SCOPED_TURN = 1;

const SCOPE_HIGHLIGHT =
  "bg-light-blue/50 outline-dark-blue/30 outline outline-1 -outline-offset-1";
const OUT_OF_SCOPE = "opacity-30";
const BAR = "h-1.5 rounded-xs";

function MessageBars({
  widths,
  speaker,
  inScope,
}: {
  widths: string[];
  speaker: "user" | "agent";
  inScope: boolean;
}) {
  const user = speaker === "user";
  return (
    <div
      className={cn(
        "flex h-6 items-center gap-1 rounded-md px-2.5",
        user ? "bg-light-blue self-end" : "bg-foreground/5 self-start",
        !inScope && OUT_OF_SCOPE,
      )}
    >
      {widths.map((width, index) => (
        <span
          key={index}
          className={cn(
            BAR,
            width,
            user ? "bg-dark-blue/30" : "bg-foreground/20",
          )}
        />
      ))}
    </div>
  );
}

/** A placeholder support conversation; the part the hovered or focused scope scores is highlighted. */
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
      <p className="text-sm font-bold">{SCOPE_CAPTIONS[highlighted]}</p>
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
              key={index}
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
              <MessageBars
                widths={turn.question}
                speaker="user"
                inScope={turnInScope}
              />
              {turn.tool ? (
                <div
                  className={cn(
                    "-ml-0.5 flex items-center gap-1.5 self-start rounded-sm px-1.5 py-px",
                    step && scoped && SCOPE_HIGHLIGHT,
                    !stepInScope && OUT_OF_SCOPE,
                  )}
                >
                  {renderFilterIcon("TOOL")}
                  <span className="flex h-4 items-center">
                    <span className={cn(BAR, turn.tool, "bg-foreground/20")} />
                  </span>
                  <span className="text-muted-foreground flex">
                    <ChevronRight size="sm" />
                  </span>
                </div>
              ) : null}
              <MessageBars
                widths={turn.answer}
                speaker="agent"
                inScope={turnInScope}
              />
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** A tab label at the line height of a labelled tab, without the native title a `label` prop adds: the hover card describes the tab. */
function ScopeTabLabel({ children }: { children: string }) {
  return <span className="leading-normal">{children}</span>;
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
            closeDelay={0}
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
                    <Tabs.Trigger value={EvalTargetObject.EVENT}>
                      <ScopeTabLabel>Observations</ScopeTabLabel>
                    </Tabs.Trigger>
                  </ScopeTabHighlight>
                  <ScopeTabHighlight
                    scope={EvalTargetObject.TRACE_TRANSCRIPT}
                    onHighlight={setHighlightedScope}
                  >
                    {traceAvailable ? (
                      <Tabs.Trigger
                        value={EvalTargetObject.TRACE_TRANSCRIPT}
                        releaseStatus="beta"
                      >
                        <ScopeTabLabel>Traces</ScopeTabLabel>
                      </Tabs.Trigger>
                    ) : (
                      <Tabs.Trigger
                        value={EvalTargetObject.TRACE_TRANSCRIPT}
                        disabled
                        title="Coming soon"
                      >
                        <ScopeTabLabel>Traces</ScopeTabLabel>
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
                        releaseStatus="beta"
                      >
                        <ScopeTabLabel>Sessions</ScopeTabLabel>
                      </Tabs.Trigger>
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
