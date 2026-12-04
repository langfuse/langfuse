import { useState } from "react";
import { type FilterState } from "@langfuse/shared";
import {
  TOPICS_FACET_TEST_MAX_TRACES,
  type TopicFacetOutputDefinition,
  type TopicFacetTestResult,
} from "@langfuse/shared/topics";
import {
  FlaskConical,
  Pencil,
  Play,
  RotateCcw,
  Shuffle,
} from "@langfuse/icons";
import { Button } from "@/src/components/design-system/Button/Button";
import { Checkbox } from "@/src/components/design-system/Checkbox/Checkbox";
import { usePeekNavigation } from "@/src/components/table/peek/hooks/usePeekNavigation";
import { api } from "@/src/utils/api";
import { cn } from "@/src/utils/tailwind";
import { type FacetRow } from "../facet-topics";
import { TopicTraceFilterSection } from "../TopicTraceFilterSection";
import { TopicTraceList } from "../TopicTraceList";
import { TopicsErrorMessage } from "../TopicsErrorMessage";
import { useTopicTraceFilter } from "../useTopicTraceFilter";

const POLL_INTERVAL_MS = 1_000;

type TopicFacetTestPanelProps = {
  projectId: string;
  prompt: string;
  outputDefinition: TopicFacetOutputDefinition | null;
  canRun: boolean;
};

/** Runs the unsaved facet on up to 10 picked or random traces in the background. */
export function TopicFacetTestPanel({
  projectId,
  prompt,
  outputDefinition,
  canRun,
}: TopicFacetTestPanelProps) {
  const [filter, setFilter] = useState<FilterState>([]);
  const traceFilter = useTopicTraceFilter({
    projectId,
    active: true,
    filters: filter,
    onFiltersChange: setFilter,
  });
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [run, setRun] = useState<{
    testId: string;
    snapshot: string;
    traceIds: string[];
  } | null>(null);
  const [editingTraces, setEditingTraces] = useState(true);
  const peekNavigation = usePeekNavigation({
    tableName: "topics-facet-test",
    isV4: true,
    queryParams: ["observation", "display", "timestamp", "traceId"],
  });
  const startTest = api.topics.startFacetTest.useMutation();
  const test = api.topics.facetTest.useQuery(
    { projectId, testId: run?.testId ?? "" },
    {
      enabled: Boolean(run),
      refetchInterval: (query) =>
        query.state.data?.status === "running" ? POLL_INTERVAL_MS : false,
    },
  );
  const snapshot = JSON.stringify({ prompt, outputDefinition });
  const preview =
    traceFilter.preview.status === "ready" ? traceFilter.preview.traces : [];
  const promptReady = prompt.trim().length >= 10;
  const result = test.data;
  const results = result?.results ?? [];
  const running =
    Boolean(run) && result?.status !== "done" && result?.status !== "failed";

  const start = async (
    traces:
      | { type: "picked"; traces: { id: string; timestamp: Date }[] }
      | { type: "random"; filter: FilterState },
  ) => {
    const { testId } = await startTest.mutateAsync({
      projectId,
      prompt,
      outputDefinition,
      traces,
    });
    setRun({
      testId,
      snapshot,
      traceIds: traces.type === "picked" ? traces.traces.map((t) => t.id) : [],
    });
    setEditingTraces(false);
  };
  const runPicked = (ids: string[]) =>
    start({
      type: "picked",
      traces: preview
        .filter((trace) => ids.includes(trace.id))
        .map((trace) => ({ id: trace.id, timestamp: trace.timestamp })),
    }).catch(() => undefined);
  const runRandom = () =>
    start({ type: "random", filter }).catch(() => undefined);
  const runAgain = () =>
    run && run.traceIds.length > 0 ? runPicked(run.traceIds) : runRandom();

  return (
    <div className="flex flex-col gap-5 p-6">
      <h2 className="flex items-center gap-2 text-base font-bold">
        <FlaskConical size="sm" aria-hidden /> Test on sample traces
      </h2>

      {editingTraces ? (
        <>
          <TopicTraceFilterSection
            projectId={projectId}
            filters={filter}
            onFiltersChange={setFilter}
            kind="snapshot"
            title="Choose traces"
            description={null}
            model={traceFilter}
            showPreview={false}
          />
          <section className="flex flex-col gap-2">
            <div className="flex items-baseline justify-between gap-2">
              <span className="text-sm font-bold">
                Pick traces{" "}
                <span className="text-muted-foreground font-normal">
                  {selectedIds.length}/{TOPICS_FACET_TEST_MAX_TRACES} selected
                </span>
              </span>
              {selectedIds.length > 0 && (
                <Button
                  text="Clear"
                  variant="ghost"
                  size="sm"
                  onClick={() => setSelectedIds([])}
                />
              )}
            </div>
            <div className="bg-background max-h-72 divide-y overflow-y-auto rounded-md border text-sm">
              {preview.length === 0 && (
                <p className="text-muted-foreground px-3 py-6 text-center text-xs">
                  {traceFilter.preview.status === "loading"
                    ? "Loading traces…"
                    : "No matching traces in the last 7 days."}
                </p>
              )}
              {preview.map((trace) => {
                const checked = selectedIds.includes(trace.id);
                const disabled =
                  !checked &&
                  selectedIds.length >= TOPICS_FACET_TEST_MAX_TRACES;
                return (
                  <label
                    key={trace.id}
                    className={cn(
                      "flex cursor-pointer items-center gap-3 px-3 py-2",
                      checked && "bg-accent/60",
                      disabled && "cursor-not-allowed opacity-50",
                    )}
                  >
                    <Checkbox
                      checked={checked}
                      disabled={disabled}
                      aria-label={`Select trace ${trace.name ?? trace.id}`}
                      onCheckedChange={() =>
                        setSelectedIds((prev) =>
                          prev.includes(trace.id)
                            ? prev.filter((id) => id !== trace.id)
                            : [...prev, trace.id],
                        )
                      }
                    />
                    <span className="text-muted-foreground w-36 shrink-0 font-mono text-xs">
                      {new Date(trace.timestamp).toLocaleString()}
                    </span>
                    <span
                      className="min-w-0 flex-1 truncate"
                      title={trace.name ?? trace.id}
                    >
                      {trace.name ?? trace.id}
                    </span>
                    <span className="text-muted-foreground shrink-0 text-xs">
                      {trace.environment}
                    </span>
                  </label>
                );
              })}
            </div>
            <div className="flex flex-wrap items-center justify-end gap-2">
              <span className="text-muted-foreground mr-auto text-xs">
                Uses the summary model. Runs in the background; nothing is
                stored.
              </span>
              <Button
                text={`Run on ${TOPICS_FACET_TEST_MAX_TRACES} random traces`}
                icon={Shuffle}
                variant="secondary"
                size="sm"
                disabled={!canRun || !promptReady}
                loading={startTest.isPending}
                onClick={runRandom}
              />
              <Button
                text={
                  selectedIds.length > 0
                    ? `Run on ${selectedIds.length} selected`
                    : "Run on selected"
                }
                icon={Play}
                size="sm"
                disabled={!canRun || !promptReady || selectedIds.length === 0}
                loading={startTest.isPending}
                onClick={() => runPicked(selectedIds)}
              />
            </div>
          </section>
        </>
      ) : (
        <div className="bg-background flex items-center gap-2 rounded-md border px-3 py-2 text-sm">
          <span className="text-muted-foreground">Testing on</span>
          <span className="font-medium">
            {result?.total ? `${result.total} traces` : "sample traces"}
          </span>
          <span className="flex-1" />
          {!running && (
            <Button
              text="Run again"
              icon={RotateCcw}
              variant="ghost"
              size="sm"
              disabled={!canRun || !promptReady}
              onClick={runAgain}
            />
          )}
          <Button
            text="Change traces"
            icon={Pencil}
            variant="ghost"
            size="sm"
            onClick={() => setEditingTraces(true)}
          />
        </div>
      )}

      {startTest.error && (
        <TopicsErrorMessage message={startTest.error.message} />
      )}
      {result?.status === "failed" && result.error && (
        <TopicsErrorMessage message={result.error} />
      )}

      {running && (
        <section className="bg-background flex flex-col gap-2 rounded-md border p-3">
          <span className="text-sm">
            Summarizing{" "}
            <span className="font-medium tabular-nums">
              {results.length} of {result?.total || "…"}
            </span>
          </span>
          <div className="bg-muted h-1.5 overflow-hidden rounded-full">
            <div
              className="bg-foreground h-full transition-all"
              style={{
                width: result?.total
                  ? `${(results.length / result.total) * 100}%`
                  : "0%",
              }}
            />
          </div>
          <p className="text-muted-foreground text-xs">
            Keeps running if you leave this page. You can keep editing.
          </p>
        </section>
      )}

      {run && result?.status === "done" && run.snapshot !== snapshot && (
        <div className="flex items-center justify-between gap-3 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
          Instructions or categories changed since this run.
          <Button
            text="Run again"
            variant="secondary"
            size="sm"
            disabled={!canRun || !promptReady}
            onClick={runAgain}
          />
        </div>
      )}

      {results.length > 0 && (
        <div className="bg-background flex h-[460px] min-h-0 flex-col overflow-hidden rounded-md border">
          <TopicTraceList
            projectId={projectId}
            title="Summaries"
            totalCount={results.length}
            divider="none"
            rowHeightKey="topicFacetTest"
            traces={{
              rows: results.map(toFacetRow),
              isLoading: false,
              isLoadingMore: false,
              error: null,
              hasMore: false,
              loadMore: () => undefined,
            }}
            peekView={{ itemType: "TRACE", ...peekNavigation }}
          />
        </div>
      )}
    </div>
  );
}

function toFacetRow(result: TopicFacetTestResult): FacetRow {
  return {
    traceId: result.traceId,
    summary: result.summary || (result.reason ?? ""),
    topicId: null,
    topicName: null,
    outcome: "assigned",
    labels: result.label ? [result.label] : [],
    facetVersion: 0,
    unitStartTime: result.timestamp,
  } as FacetRow;
}
