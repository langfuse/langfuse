import { Trace, type TraceProps } from "@/src/features/traces/components/Trace";
import { type RootIOStatus } from "@/src/features/events/hooks/useEventsTraceData";
import { type useTraceDetailData } from "@/src/features/traces/hooks/useTraceDetailData";
import { useLatched } from "@/src/hooks/useLatched";
import { ObservabilityEntityDetailHeader } from "@/src/components/ObservabilityEntityDetailHeader/ObservabilityEntityDetailHeader";
import { InlineErrorState } from "@/src/components/design-system/InlineErrorState/InlineErrorState";

type TraceDetailData = NonNullable<
  ReturnType<typeof useTraceDetailData>["data"]
>;

type TraceDetailErrorState =
  | {
      kind: "unavailable" | "error";
      isRetrying: boolean;
      onRetry: () => void;
    }
  | {
      kind: "too-large";
    };

function renderTraceErrorContent(errorState: TraceDetailErrorState) {
  if (errorState.kind === "unavailable") {
    return (
      <InlineErrorState
        message="This trace isn't available"
        description="It may still be processing or was deleted."
        onRetry={errorState.onRetry}
        isRetrying={errorState.isRetrying}
      />
    );
  }
  if (errorState.kind === "too-large") {
    return (
      <p role="status" className="text-muted-foreground text-center text-sm">
        This trace is too large to show here
      </p>
    );
  }
  return (
    <InlineErrorState
      message="Couldn't load this trace"
      onRetry={errorState.onRetry}
      isRetrying={errorState.isRetrying}
    />
  );
}

/**
 * The trace detail body (`<Trace>`), shared by the peek and the standalone
 * page so the invocation isn't copy-pasted. A cold load renders `<Trace>` in
 * its loading state; while `isPlaceholderData`, `<Trace>` keeps the previous
 * trace on screen dimmed and inert. `keySuffix` lets a caller force a remount
 * when the focused item changes (e.g. the observation peek keys on the
 * observation id).
 */
export function TraceDetailBody({
  trace,
  context,
  keySuffix,
  truncatedAtObservations,
  isPlaceholderData = false,
  rootIOStatus,
  errorState,
  layout,
  header,
}: {
  trace: TraceDetailData | undefined;
  context: NonNullable<TraceProps["context"]>;
  keySuffix?: string;
  layout?: TraceProps["layout"];
  header: TraceProps["header"];
  /** Observation cap this trace was loaded under, when it hit it. */
  truncatedAtObservations?: number;
  /** `trace` is the previous trace, kept while the next one loads. */
  isPlaceholderData?: boolean;
  rootIOStatus: RootIOStatus | undefined;
  /** Inline unavailable, too-large, or error state rendered in place of the trace body. */
  errorState?: TraceDetailErrorState;
}) {
  // Held while placeholder: `keySuffix` already names the next item, and a key
  // mixing it with the previous trace's id would remount twice per switch.
  const traceKey = useLatched(
    keySuffix ? `${trace?.id}-${keySuffix}` : trace?.id,
    isPlaceholderData,
  );
  if (errorState && (!trace || isPlaceholderData)) {
    return (
      <div className="flex h-full w-full min-w-0 flex-col overflow-hidden">
        <ObservabilityEntityDetailHeader {...header} metrics={[]} />
        <div className="flex min-h-0 flex-1 items-center justify-center p-6">
          {renderTraceErrorContent(errorState)}
        </div>
      </div>
    );
  }
  if (!trace)
    return (
      <Trace isLoading context={context} layout={layout} header={header} />
    );
  return (
    <Trace
      key={traceKey}
      trace={trace}
      scores={trace.scores}
      corrections={trace.corrections}
      observations={trace.observations}
      projectId={trace.projectId}
      context={context}
      layout={layout}
      header={header}
      truncatedAtObservations={truncatedAtObservations}
      isPlaceholderData={isPlaceholderData}
      rootIOStatus={rootIOStatus}
    />
  );
}
