import { useState } from "react";
import { type FilterState } from "@langfuse/shared";
import { type TopicFacetOutputDefinition } from "@langfuse/shared/topics";
import { Play, Shuffle } from "@langfuse/icons";
import { Badge } from "@/src/components/design-system/Badge/Badge";
import { Button } from "@/src/components/design-system/Button/Button";
import { Checkbox } from "@/src/components/design-system/Checkbox/Checkbox";
import { TextLink } from "@/src/components/design-system/table/internal/TextLink/TextLink.pure";
import { api, type RouterOutputs } from "@/src/utils/api";
import { cn } from "@/src/utils/tailwind";
import { topicLabelBadgeColor } from "../prepare-topic-display";
import { TopicTraceFilterSection } from "../TopicTraceFilterSection";
import { useTopicTraceFilter } from "../useTopicTraceFilter";

const MAX_TRACES = 10;
const CONCURRENCY = 3;

type TestResult = RouterOutputs["topics"]["testFacet"];
type TestRow = { traceId: string; name: string | null } & (
  | { status: "running" }
  | TestResult
);

type TopicFacetTestPanelProps = {
  projectId: string;
  prompt: string;
  outputDefinition: TopicFacetOutputDefinition | null;
  canRun: boolean;
};

/** Summarizes picked traces with the unsaved facet, a few at a time; nothing is stored. */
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
  const [rows, setRows] = useState<TestRow[]>([]);
  const [ranWith, setRanWith] = useState<string | null>(null);
  const testFacet = api.topics.testFacet.useMutation();
  const traces =
    traceFilter.preview.status === "ready" ? traceFilter.preview.traces : [];
  const definition = JSON.stringify({ prompt, outputDefinition });
  const running = rows.some((row) => row.status === "running");
  const labels =
    outputDefinition?.labels?.options.map((option) => option.value) ?? [];

  const run = async () => {
    const picked = traces.filter((trace) => selectedIds.includes(trace.id));
    setRanWith(definition);
    setRows(
      picked.map((trace) => ({
        traceId: trace.id,
        name: trace.name ?? null,
        status: "running",
      })),
    );
    const queue = [...picked];
    const worker = async () => {
      for (let trace = queue.shift(); trace; trace = queue.shift()) {
        const traceId = trace.id;
        const result: TestResult = await testFacet
          .mutateAsync({
            projectId,
            prompt,
            outputDefinition,
            traceId,
            timestamp: trace.timestamp,
          })
          .catch(() => ({
            status: "failed",
            reason: "The test failed. Try again.",
          }));
        setRows((current) =>
          current.map((row) =>
            row.traceId === traceId ? { ...row, ...result } : row,
          ),
        );
      }
    };
    await Promise.all(
      Array.from({ length: Math.min(CONCURRENCY, picked.length) }, worker),
    );
  };

  const toggle = (id: string) =>
    setSelectedIds((current) =>
      current.includes(id)
        ? current.filter((item) => item !== id)
        : [...current, id].slice(-MAX_TRACES),
    );
  const pickRandom = () =>
    setSelectedIds(
      [...traces]
        .sort(() => Math.random() - 0.5)
        .slice(0, MAX_TRACES)
        .map((trace) => trace.id),
    );

  return (
    <div className="flex flex-col gap-5 p-6">
      <TopicTraceFilterSection
        projectId={projectId}
        filters={filter}
        onFiltersChange={setFilter}
        model={traceFilter}
        kind="snapshot"
        description={null}
        showPreview={false}
      />
      <section className="flex flex-col gap-2">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-bold">
            Matching traces{" "}
            <span className="text-muted-foreground font-normal">
              · {selectedIds.length}/{MAX_TRACES} selected
            </span>
          </h3>
          <Button
            text="Pick random"
            icon={Shuffle}
            variant="ghost"
            size="sm"
            disabled={traces.length === 0}
            onClick={pickRandom}
          />
        </div>
        <div className="bg-background max-h-64 divide-y overflow-y-auto rounded-md border text-sm">
          {traces.length === 0 && (
            <p className="text-muted-foreground px-3 py-6 text-center text-xs">
              {traceFilter.preview.status === "loading"
                ? "Loading traces…"
                : "No matching traces in the last 7 days."}
            </p>
          )}
          {traces.map((trace) => {
            const checked = selectedIds.includes(trace.id);
            return (
              <label
                key={trace.id}
                className={cn(
                  "flex cursor-pointer items-center gap-3 px-3 py-2",
                  checked && "bg-accent/60",
                )}
              >
                <Checkbox
                  checked={checked}
                  aria-label={`Select trace ${trace.name ?? trace.id}`}
                  onCheckedChange={() => toggle(trace.id)}
                />
                <span className="text-muted-foreground shrink-0 font-mono text-xs whitespace-nowrap">
                  {trace.timestamp.toLocaleString(undefined, {
                    dateStyle: "short",
                    timeStyle: "short",
                  })}
                </span>
                <span
                  className="min-w-0 flex-1 truncate"
                  title={trace.name ?? trace.id}
                >
                  {trace.name ?? trace.id}
                </span>
              </label>
            );
          })}
        </div>
        <div className="flex items-center justify-end gap-3">
          <span className="text-muted-foreground mr-auto text-xs">
            {prompt.trim().length < 10
              ? "Write the instructions first, then run a test."
              : "Uses the project's summary model. Nothing is stored."}
          </span>
          <Button
            text={
              selectedIds.length > 1
                ? `Run test on ${selectedIds.length} traces`
                : "Run test"
            }
            icon={Play}
            disabled={
              !canRun ||
              running ||
              selectedIds.length === 0 ||
              prompt.trim().length < 10
            }
            loading={running}
            onClick={() => {
              // Each row carries its own error.
              run().catch(() => undefined);
            }}
          />
        </div>
      </section>
      {rows.length > 0 && (
        <section className="flex flex-col gap-2">
          <h3 className="text-sm font-bold">Results</h3>
          {ranWith !== definition && (
            <p className="text-muted-foreground text-xs">
              The facet changed since this run. Run the test again to see the
              new output.
            </p>
          )}
          <div className="divide-y rounded-md border text-sm">
            {rows.map((row) => (
              <div
                key={row.traceId}
                className="flex flex-col gap-1 px-3 py-2.5"
              >
                <div className="flex items-center gap-2">
                  <TextLink
                    path={`/project/${projectId}/traces/${encodeURIComponent(row.traceId)}`}
                    value={row.name ?? row.traceId}
                    external
                  />
                  {row.status === "done" && row.label && (
                    <Badge
                      text={row.label}
                      size="sm"
                      color={topicLabelBadgeColor(row.label, labels)}
                    />
                  )}
                </div>
                <TestRowBody row={row} />
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

const OUTCOME_TEXT = {
  not_applicable: "Not applicable: nothing for this facet to describe.",
  insufficient_input: "Not enough content to decide.",
} as const;

function TestRowBody({ row }: { row: TestRow }) {
  if (row.status === "running")
    return <span className="text-muted-foreground text-xs">Summarizing…</span>;
  if (row.status !== "done")
    return <span className="text-muted-foreground text-xs">{row.reason}</span>;
  return (
    <>
      <span>
        {row.outcome === "applicable" ? row.summary : OUTCOME_TEXT[row.outcome]}
      </span>
      {row.notes && (
        <span className="text-muted-foreground text-xs">
          Evidence: {row.notes}
        </span>
      )}
    </>
  );
}
