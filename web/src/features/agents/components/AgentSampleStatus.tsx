import { Accordion } from "@/src/components/design-system/Accordion/Accordion";
import { cva } from "class-variance-authority";
import { Button } from "@/src/components/design-system/Button/Button";
import { InlineButton } from "@/src/components/design-system/InlineButton/InlineButton";
import { Progress } from "@/src/components/design-system/Progress/Progress";
import { Spinner } from "@/src/components/design-system/Spinner/Spinner";
import { AGENT_CALL_SAMPLE as limits } from "../lib/nativeAgentReads";
import type { useAgentRecentCalls } from "../hooks/useAgentRecentCalls";

const statusLayout = cva(
  "text-muted-foreground flex flex-wrap justify-between gap-3 px-4 text-xs leading-relaxed",
  {
    variants: {
      empty: {
        true: "m-auto w-full max-w-md flex-col items-start py-7",
        false: "items-center border-b py-3",
      },
    },
  },
);
const detailsLayout = cva("flex min-w-0 flex-col", {
  variants: {
    empty: {
      true: "w-full gap-2",
      false: "flex-1 basis-52 gap-1.5",
    },
  },
});

type Sample = ReturnType<typeof useAgentRecentCalls>;

function skipAdvice(skipped: NonNullable<Sample["data"]>["skipped"]) {
  if (skipped.request || skipped.timeout)
    return "Some trace details didn’t load. Try again or choose a shorter period.";
  if (skipped.large || skipped.bytes)
    return "Try a period with smaller traces. Large traces can exceed the sample limits.";
  return "Check that agent spans and their parents were exported in the same trace.";
}

function Guidance({ sample }: { sample: Sample }) {
  const { data, failed, denied } = sample;
  if (denied)
    return (
      <p>
        You need tracing access to inspect agent calls. Check your project
        permissions.
      </p>
    );
  if (failed)
    return (
      <p>
        <strong className="text-foreground block text-sm font-bold">
          Couldn’t load recorded runs
        </strong>
        Retry or choose a shorter period.
        {data && " Previously sampled traces stay visible."}
      </p>
    );
  if (!data) return <p>Waiting for a connection to load recorded runs.</p>;
  if (data.paused && sample.hasMore)
    return (
      <p>
        Sampling paused before the batch finished. Choose Sample more to
        continue where it stopped.
      </p>
    );
  if (!data.inspectedTraceCount && data.skippedTraceCount) {
    return (
      <p>
        <strong className="text-foreground block text-sm font-bold">
          No complete traces to display
        </strong>
        {skipAdvice(data.skipped)}
      </p>
    );
  }
  if (data.inspectedTraceCount) {
    return data.traces.some((trace) => trace.entries.length > 0) ? (
      <p>No handoffs observed in the sampled paths.</p>
    ) : (
      <p>
        No entry agent could be identified. Include the start of the trace in
        the date range and check the parent spans.
      </p>
    );
  }
  return (
    <div className="flex max-w-md flex-col items-start gap-1">
      <strong className="text-foreground text-sm font-bold">
        No recorded agent starts found in this sample
      </strong>
      <p>
        A name on a model or tool can identify an agent. To show its path,
        record a named agent span for each invocation, even when it runs alone.
      </p>
      <InlineButton
        text="How to nest observations"
        href="https://langfuse.com/docs/observability/sdk/instrumentation#nesting-observations"
      />
    </div>
  );
}

export function AgentSampleStatus({ sample }: { sample: Sample }) {
  const { data, loading, progress, hasMore, failed, denied } = sample;
  const skipped = data?.skipped;
  const reasons = skipped
    ? [
        skipped.large &&
          skipped.large + " over " + limits.spans + " observations",
        skipped.incomplete &&
          skipped.incomplete + " with missing or ambiguous parents or metadata",
        skipped.request &&
          skipped.request +
            (skipped.request === 1 ? " failed read" : " failed reads"),
        skipped.timeout && skipped.timeout + " timed out",
        skipped.bytes && skipped.bytes + " over the batch size limit",
      ]
        .filter(Boolean)
        .join(" · ")
    : "";
  const count = data?.inspectedTraceCount ?? 0;
  const empty = !count;
  const retry =
    failed ||
    (empty && !data?.paused && !!(skipped?.request || skipped?.timeout));
  return (
    <div className={statusLayout({ empty })}>
      <div className={detailsLayout({ empty })}>
        {data && !denied && (
          <p className="tabular-nums">
            {count.toLocaleString()} {count === 1 ? "trace" : "traces"} sampled
            · {data.observationCount.toLocaleString()}{" "}
            {data.observationCount === 1 ? "observation" : "observations"}
          </p>
        )}
        {loading ? (
          <div role="status" className="flex max-w-sm flex-col gap-2">
            <div className="text-foreground flex items-center gap-2 text-sm font-bold">
              <Spinner size="sm" variant="muted" />
              {progress?.total
                ? "Checking agent calls"
                : "Finding recent agent runs…"}
            </div>
            {progress && progress.total > 0 && (
              <>
                <div aria-hidden>
                  <Progress value={(100 * progress.checked) / progress.total} />
                </div>
                <span className="tabular-nums">
                  {progress.checked} of {progress.total}{" "}
                  {progress.total === 1 ? "trace" : "traces"} checked ·{" "}
                  {progress.observations.toLocaleString()}{" "}
                  {progress.observations === 1 ? "observation" : "observations"}{" "}
                  verified
                </span>
              </>
            )}
          </div>
        ) : (
          (failed || !data || data.paused || data.calls.length === 0) && (
            <Guidance sample={sample} />
          )
        )}
        {skipped?.bytes && hasMore && !failed && !loading ? (
          <p>
            Large traces use the batch budget. Choose Sample more to check the
            remaining traces.
          </p>
        ) : null}
        {reasons && (
          <p>
            {data?.skippedTraceCount} skipped · {reasons}
          </p>
        )}
        {!denied && (
          <Accordion type="single" collapsible>
            <Accordion.Item value="sampling">
              <Accordion.Trigger size="sm">
                How sampling works
              </Accordion.Trigger>
              <Accordion.Content>
                <div className="flex max-w-md flex-col gap-1 py-2 text-xs">
                  <p>
                    Each batch checks up to {limits.traces} recent traces in{" "}
                    {limits.milliseconds / 1000} seconds. Only complete traces
                    with up to {limits.spans} observations count. The sample
                    covers up to {limits.maxTraces} traces from the latest{" "}
                    {limits.candidates * limits.maxPages} recorded starts.
                  </p>
                  <p>
                    Choose Sample more to check older traces when available.
                    Change the date range to start a new sample. Each batch
                    stops after {limits.bytes / 1_000_000} MB of observation
                    details.
                  </p>
                  <p>
                    For OpenTelemetry, set <code>gen_ai.operation.name</code> to{" "}
                    <code>invoke_agent</code> and <code>gen_ai.agent.name</code>{" "}
                    on each agent span. A single agent counts as a path. For a
                    handoff, nest the second agent’s run under the caller in the
                    same trace. Inferred runs don’t establish calls.
                  </p>
                </div>
              </Accordion.Content>
            </Accordion.Item>
          </Accordion>
        )}
        {data?.capped && !loading && (
          <p>
            Sample limit reached. Change the date range to inspect other traces.
          </p>
        )}
      </div>
      {!denied && (retry || hasMore) && (
        <div className="flex flex-wrap gap-2">
          {retry && (
            <Button
              variant="outline"
              size="sm"
              text={
                failed || data?.batches === 1 ? "Retry" : "Restart from newest"
              }
              disabled={loading}
              onClick={() => {
                sample.retry();
              }}
            />
          )}
          {hasMore && !failed && (
            <Button
              variant="outline"
              size="sm"
              text="Sample more"
              disabled={loading}
              onClick={() => {
                sample.more();
              }}
            />
          )}
        </div>
      )}
    </div>
  );
}
