import { useState } from "react";
import { EvalTargetObject, type FilterState } from "@langfuse/shared";
import { type TopicFacetOutputDefinition } from "@langfuse/shared/topics";
import { Clock } from "@langfuse/icons";
import { Switch } from "@/src/components/design-system/Switch/Switch";
import { PrettyJsonView } from "@/src/components/ui/PrettyJsonView";
import {
  SampleObservationSelectorBase,
  type SampleObservation,
} from "@/src/features/evals/v2/components/Evaluators/Testing/components/SampleObservationSelectorBase/SampleObservationSelectorBase";
import { resolveSelection } from "@/src/features/evals/v2/components/Evaluators/Testing/components/EvaluatorSampleObservationSelector/EvaluatorSampleObservationSelector";
import { SectionHeader } from "@/src/features/evals/v2/components/Evaluators/Testing/components/SectionHeader/SectionHeader";
import { TestRunButton } from "@/src/features/evals/v2/components/Evaluators/Testing/components/TestRunButton/TestRunButton";
import { TRACE_TRANSCRIPT_SAMPLE_FIELD_REGISTRY } from "@/src/features/evals/v2/constants/evaluatorSearchRegistry";
import { TRACE_FILTER_TOOLTIP } from "@/src/features/evals/v2/constants/ruleScopeCopy";
import { env } from "@/src/env.mjs";
import { createEvaluatorSetupStore } from "@/src/features/evals/v2/store/evaluatorSetupStore/evaluatorSetupStore";
import { EvaluatorSetupStoreProvider } from "@/src/features/evals/v2/store/evaluatorSetupStore/EvaluatorSetupStoreProvider";
import { api, type RouterOutputs } from "@/src/utils/api";
import { formatNumber } from "@/src/fns/formatting/formatNumber.pure";
import { MAX_FACET_PROMPT_LENGTH } from "./topic-facet-draft";

const DAY_MS = 86_400_000;
const NO_LEADING_COLUMNS: Parameters<
  typeof SampleObservationSelectorBase
>[0]["leadingColumns"] = [];
const preserveObservedOptions: Parameters<
  typeof SampleObservationSelectorBase
>[0]["mapObservedOptions"] = (observed) => observed;

type TestResult = RouterOutputs["topics"]["testFacet"];

/** The trace-level evaluator test UI, run with the unsaved facet; nothing is stored. */
export function TopicFacetTestPanel({
  projectId,
  prompt,
  outputDefinition,
  outputError,
  canRun,
  onTestStarted,
}: {
  projectId: string;
  prompt: string;
  outputDefinition: TopicFacetOutputDefinition | null;
  /** Why the labels cannot be tested yet, or null. */
  outputError: string | null;
  canRun: boolean;
  onTestStarted: () => void;
}) {
  const [timeRange] = useState(() => {
    const to = new Date();
    return { from: new Date(to.getTime() - 7 * DAY_MS), to };
  });
  const [filter, setFilter] = useState<FilterState>([]);
  const [selected, setSelected] = useState<SampleObservation | null>(null);
  const [result, setResult] = useState<{
    traceId: string;
    definition: string;
    durationMs: number;
    value: TestResult;
  } | null>(null);
  const [rawOpen, setRawOpen] = useState(false);
  // The evaluator's trace view reads its setup store; a blank one stands in.
  const [evaluatorStore] = useState(() =>
    createEvaluatorSetupStore({ initialEvaluator: null, mode: "create" }),
  );
  const testFacet = api.topics.testFacet.useMutation();
  const definition = JSON.stringify({ prompt, outputDefinition });

  const run = async () => {
    if (!selected?.traceId) return;
    onTestStarted();
    const started = Date.now();
    const value: TestResult = await testFacet
      .mutateAsync({
        projectId,
        prompt,
        outputDefinition,
        traceId: selected.traceId,
        timestamp: selected.startTime,
      })
      .catch(() => ({
        status: "failed",
        reason: "The test failed. Try again.",
      }));
    setResult({
      traceId: selected.traceId,
      definition,
      durationMs: Date.now() - started,
      value,
    });
  };

  const disabledReason = testDisabledReason(
    canRun,
    prompt,
    outputError,
    selected,
  );
  const shown = result && result.traceId === selected?.traceId ? result : null;

  return (
    <EvaluatorSetupStoreProvider store={evaluatorStore}>
      <div className="flex min-h-0 flex-1 flex-col gap-4 p-6">
        <SampleObservationSelectorBase
          projectId={projectId}
          timeRange={timeRange}
          filterState={filter}
          onFilterStateChange={setFilter}
          previewFilters={filter}
          tableName="topics-facet-sample-traces"
          registry={TRACE_TRANSCRIPT_SAMPLE_FIELD_REGISTRY}
          selectedObservationId={selected?.id ?? null}
          onSelect={setSelected}
          onOpenTrace={(observation) =>
            window.open(
              `${env.NEXT_PUBLIC_BASE_PATH ?? ""}/project/${projectId}/traces/${encodeURIComponent(observation.traceId ?? "")}`,
              "_blank",
              "noopener,noreferrer",
            )
          }
          leadingColumns={NO_LEADING_COLUMNS}
          resolveSelection={resolveSelection}
          getRowClassName={undefined}
          filterTitle="Test on traces"
          filterDescription="A trace matches if at least one of its observations matches all filters."
          filterTooltip={TRACE_FILTER_TOOLTIP}
          matchingDescription=""
          matchingTooltip=""
          formatCount={(count) =>
            `${formatNumber(count, { notation: "compact" })} ${count === 1 ? "match" : "matches"}`
          }
          mapObservedOptions={preserveObservedOptions}
          samplePresentation="detail"
          targetObject={EvalTargetObject.TRACE_TRANSCRIPT}
        />
        <section className="flex shrink-0 flex-col gap-2">
          <SectionHeader
            title="Test"
            meta={null}
            description={null}
            tooltip="Summarize the trace above with this facet to check its output."
            trailing={
              <TestRunButton
                isPending={testFacet.isPending}
                disabledReason={disabledReason}
                onRun={() => {
                  // Failures become the result shown below.
                  run().catch(() => undefined);
                }}
              />
            }
          />
          {shown ? (
            <FacetTestResult
              result={shown.value}
              durationMs={shown.durationMs}
              labeled={Boolean(outputDefinition?.labels)}
              stale={shown.definition !== definition}
              rawOpen={rawOpen}
              onRawOpenChange={setRawOpen}
            />
          ) : (
            <p className="text-muted-foreground text-sm">
              Runs the facet on this trace with the project&apos;s summary
              model. Nothing is stored.
            </p>
          )}
        </section>
      </div>
    </EvaluatorSetupStoreProvider>
  );
}

const OUTCOME_TEXT = {
  not_applicable: "Not applicable: nothing for this facet to describe.",
  insufficient_input: "Not enough content to decide.",
} as const;

function FacetTestResult({
  result,
  durationMs,
  labeled,
  stale,
  rawOpen,
  onRawOpenChange,
}: {
  result: TestResult;
  durationMs: number;
  labeled: boolean;
  stale: boolean;
  rawOpen: boolean;
  onRawOpenChange: (open: boolean) => void;
}) {
  return (
    <div className="ph-no-capture overflow-hidden rounded-md border">
      <div className="bg-secondary text-secondary-foreground flex items-center gap-2 border-b px-3 py-2">
        <p className="text-sm font-bold">Facet output</p>
        <span
          className="text-muted-foreground inline-flex items-center gap-1 font-mono text-xs"
          title="Duration of the test call"
        >
          <Clock size="sm" />
          {(durationMs / 1000).toFixed(2)}s
        </span>
        <label className="text-muted-foreground ml-auto flex cursor-pointer items-center gap-1.5 text-xs">
          <Switch
            size="sm"
            checked={rawOpen}
            onCheckedChange={onRawOpenChange}
          />
          Raw output
        </label>
      </div>
      <div className="flex flex-col gap-2 p-3 text-sm">
        {stale && (
          <p className="text-muted-foreground text-xs">
            The facet changed since this run. Run the test again to see the new
            output.
          </p>
        )}
        {rawOpen ? (
          <PrettyJsonView
            json={result}
            currentView="json"
            showNullValues
            stickyTopLevelKey={false}
            showObservationTypeBadge={false}
          />
        ) : (
          <ResultBody result={result} labeled={labeled} />
        )}
      </div>
    </div>
  );
}

function ResultBody({
  result,
  labeled,
}: {
  result: TestResult;
  labeled: boolean;
}) {
  if (result.status !== "done")
    return <p className="text-muted-foreground">{result.reason}</p>;
  return (
    <div className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-6 gap-y-1">
      {labeled && (
        <>
          <span className="text-muted-foreground text-xs">Label</span>
          <span className="text-muted-foreground text-xs">Summary</span>
          <span className="font-mono">{result.label ?? "none"}</span>
        </>
      )}
      <div className={labeled ? "" : "col-span-2"}>
        <p>
          {result.outcome === "applicable"
            ? result.summary
            : OUTCOME_TEXT[result.outcome]}
        </p>
        {result.notes && (
          <p className="text-muted-foreground text-xs">
            Evidence: {result.notes}
          </p>
        )}
      </div>
    </div>
  );
}

function testDisabledReason(
  canRun: boolean,
  prompt: string,
  outputError: string | null,
  selected: SampleObservation | null,
): string | null {
  if (!canRun) return "You need edit access to Topics to run tests.";
  if (prompt.trim().length < 10) return "Write the instructions first.";
  if (prompt.trim().length > MAX_FACET_PROMPT_LENGTH)
    return "Shorten the instructions first.";
  if (outputError) return outputError;
  if (!selected) return "Pick a matching trace first.";
  return null;
}
