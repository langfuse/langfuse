import { useEffect, useMemo, useRef, type ReactNode } from "react";
import {
  EvalTargetObject,
  type FilterState,
  type TracingSearchType,
} from "@langfuse/shared";
import { StringParam, useQueryParam } from "use-query-params";

import { Button } from "@/src/components/design-system/Button/Button";
import { EmptyState } from "@/src/components/illustrations/EmptyState/EmptyState";
import {
  useTraceSampleTranscript,
  type TraceTranscriptUnavailableReason,
} from "@/src/features/evals/v2/hooks/useEvaluatorTraceSample";
import { useTraceMatchingObservationIds } from "@/src/features/evals/v2/hooks/useTraceMatchingObservationIds";
import { useEvalCapture } from "@/src/features/evals/v2/hooks/useEvalCapture";
import { useEvaluatorSetupStore } from "@/src/features/evals/v2/store/evaluatorSetupStore/EvaluatorSetupStoreProvider";
import type { SampleObservation } from "@/src/features/evals/v2/components/Evaluators/Testing/components/SampleObservationSelectorBase/SampleObservationSelectorBase";
import { useViewCapture } from "@/src/features/posthog-analytics/useViewCapture";
import { DetailPageNav } from "@/src/features/navigate-detail-pages/DetailPageNav";
import { useDetailPageLists } from "@/src/features/navigate-detail-pages/DetailPageListsProvider";
import { TraceDetailBody } from "@/src/features/traces/components/TraceDetailBody";
import { TracePresentationProvider } from "@/src/features/traces/contexts/TracePresentationProvider";
import { useTraceDetailData } from "@/src/features/traces/hooks/useTraceDetailData";
import { buildLocalIsoDatePresentation } from "@/src/fns/dates/buildLocalIsoDatePresentation.pure";

const SAMPLE_LIST_KEY = "evaluator-samples";

function SampleHeader({
  title,
  count,
  children,
  nav,
}: {
  title: string;
  count: string | null;
  /** Texts after the title, on the title's baseline. */
  children?: ReactNode;
  /** Prev/next arrows, centred in the row. */
  nav?: ReactNode;
}) {
  return (
    <div className="flex min-h-7 shrink-0 items-center gap-2">
      <div className="flex min-w-0 flex-1 items-baseline gap-2">
        <h3
          className="min-w-0 truncate text-base font-bold"
          title={count ? `${title} ${count}` : title}
        >
          {title}
          {count ? (
            <span className="text-muted-foreground text-sm font-normal">
              {" "}
              {count}
            </span>
          ) : null}
        </h3>
        {children}
      </div>
      {nav}
    </div>
  );
}

const SAMPLE_CARD_CLASS_NAME =
  "bg-card flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border";

const TRACE_UNAVAILABLE_COPY: Record<
  TraceTranscriptUnavailableReason,
  { title: string; description: string; docsHref: string }
> = {
  no_messages: {
    title: "This trace cannot be evaluated",
    description:
      "Evaluations only run on traces that produce messages. Check the docs to see why this trace produced none.",
    docsHref: "https://langfuse.com/faq/all/trace-has-no-messages",
  },
  too_large: {
    title: "This trace is too large to evaluate",
    description:
      "Evaluations only run on traces up to 1,000,000 characters. Check the docs to learn more about trace limits.",
    docsHref:
      "https://langfuse.com/faq/all/trace-has-no-messages#stay-within-the-size-limits",
  },
  too_many_observations: {
    title: "This trace is too large to evaluate",
    description:
      "Evaluator tests only read traces up to the observation limit. Check the docs to learn more about trace limits.",
    docsHref:
      "https://langfuse.com/faq/all/trace-has-no-messages#stay-within-the-size-limits",
  },
};

/** Shown in place of the messages preview when a trace cannot be evaluated. */
function TraceSampleUnavailableState({
  reason,
}: {
  reason: TraceTranscriptUnavailableReason;
}) {
  const capture = useEvalCapture();
  const copy = TRACE_UNAVAILABLE_COPY[reason];
  return (
    <div className="flex min-h-0 flex-1 items-center-safe justify-center-safe overflow-y-auto">
      <EmptyState size="sm">
        <EmptyState.Illustration
          drawing="sessions"
          motion="subtle"
          backdrop="grid"
          accent="none"
        />
        <EmptyState.Title level="h4">{copy.title}</EmptyState.Title>
        <EmptyState.Description>{copy.description}</EmptyState.Description>
        <EmptyState.Actions>
          <Button
            text="Open docs"
            variant="secondary"
            href={copy.docsHref}
            onAnalyticsEvent={() =>
              capture("evaluators:trace_sample_docs_click", {
                reason,
                surface: "evaluator_setup",
              })
            }
          />
        </EmptyState.Actions>
      </EmptyState>
    </div>
  );
}

/** One sample in the trace view, under a title row with the match count and prev/next arrows. */
export function EvaluatorSampleDetail({
  projectId,
  targetObject,
  title,
  count,
  observations,
  selectedObservationId,
  pending,
  onSelect,
  filter,
  searchQuery,
  searchType,
}: {
  projectId: string;
  targetObject: EvalTargetObject;
  title: string;
  count: string | null;
  observations: SampleObservation[];
  selectedObservationId: string | null;
  pending: boolean;
  onSelect: (observation: SampleObservation | null) => void;
  filter: FilterState;
  searchQuery: string | null;
  searchType: TracingSearchType[];
}) {
  const sampleIndex = observations.findIndex(
    (observation) => observation.id === selectedObservationId,
  );
  const selected = observations[sampleIndex] ?? null;
  const { setDetailPageList } = useDetailPageLists();
  const entries = useMemo(
    () => observations.map((observation) => ({ id: observation.id })),
    [observations],
  );
  useEffect(() => {
    setDetailPageList(SAMPLE_LIST_KEY, entries);
    return () => setDetailPageList(SAMPLE_LIST_KEY, []);
  }, [entries, setDetailPageList]);

  const [, setObservation] = useQueryParam("observation", StringParam);
  const intentRef = useRef<string | null>(null);
  const isTraceTarget = targetObject === EvalTargetObject.TRACE_TRANSCRIPT;

  const detail = useTraceDetailData({
    projectId,
    traceId: selected?.traceId ?? undefined,
    timestamp: selected ? new Date(selected.startTime) : undefined,
    enabled: Boolean(selected?.traceId),
  });
  const transcript = useTraceSampleTranscript({
    projectId,
    sample: selected,
    enabled: isTraceTarget,
  });
  const matchingObservationIds = useTraceMatchingObservationIds({
    projectId,
    traceId: selected?.traceId,
    filter,
    searchQuery,
    searchType,
    enabled: !isTraceTarget,
  });
  const traceName =
    detail.data?.name || selected?.traceName || selected?.name || "Sample";
  const unavailableReason = isTraceTarget ? transcript.unavailableReason : null;
  const capture = useEvalCapture();
  const evaluatorType = useEvaluatorSetupStore((state) => state.type);
  useViewCapture(unavailableReason ? (selected?.traceId ?? null) : null, () => {
    if (!unavailableReason) return;
    capture("evaluators:trace_sample_unavailable", {
      reason: unavailableReason,
      surface: "evaluator_setup",
      evaluatorType,
    });
  });

  if (!selected) {
    return (
      <div className="flex min-h-0 flex-1 flex-col gap-2">
        <SampleHeader title={title} count={count} />
        <div className={SAMPLE_CARD_CLASS_NAME}>
          {/* Loaded samples without a selection yet are about to get one. */}
          {pending || observations.length > 0 ? (
            <div className="min-h-0 flex-1">
              <TracePresentationProvider
                presentation={isTraceTarget ? "messages" : "observation"}
              >
                <TraceDetailBody
                  trace={undefined}
                  rootIOStatus={undefined}
                  context="peek"
                  header={{
                    variant: "page",
                    headerProps: { title: "Sample", itemType: "TRACE" },
                  }}
                />
              </TracePresentationProvider>
            </div>
          ) : (
            <div className="text-muted-foreground flex min-h-0 flex-1 items-center justify-center p-6 text-sm">
              No samples in this time range.
            </div>
          )}
        </div>
      </div>
    );
  }

  const sampleTraceId = selected.traceId ?? selected.id;
  const view = isTraceTarget
    ? ({
        presentation: "messages",
        observationId: null,
      } as const)
    : ({
        presentation: "observation",
        observationId: selected.id,
      } as const);
  const viewIntent = `${view.presentation}:${view.observationId ?? sampleTraceId}`;
  const startTime = buildLocalIsoDatePresentation({
    date: new Date(selected.startTime),
  });
  const sampleNavigation = (
    <SampleHeader
      title={title}
      count={count}
      nav={
        observations.length > 1 ? (
          <DetailPageNav
            currentId={selected.id}
            listKey={SAMPLE_LIST_KEY}
            orientation="horizontal"
            compact
            path={() => ""}
            onNavigate={(entry) => {
              const next = observations.find(
                (observation) => observation.id === entry.id,
              );
              if (next) onSelect(next);
            }}
          />
        ) : null
      }
    >
      {/* In a tight row the trace name gives way before the title. */}
      <span
        className="ph-no-capture text-muted-foreground ml-auto max-w-48 min-w-0 shrink-100 truncate font-mono text-xs"
        title={traceName}
      >
        {traceName}
      </span>
      <span
        className="text-muted-foreground font-mono text-xs whitespace-nowrap"
        title={startTime?.title}
      >
        {startTime?.display}
      </span>
    </SampleHeader>
  );

  return (
    <div
      className="flex min-h-0 flex-1 flex-col gap-2"
      ref={(element) => {
        if (!element || intentRef.current === viewIntent) return;
        intentRef.current = viewIntent;
        setObservation(view.observationId ?? undefined, "replaceIn");
      }}
    >
      {sampleNavigation}
      <div className={SAMPLE_CARD_CLASS_NAME}>
        {unavailableReason ? (
          <TraceSampleUnavailableState reason={unavailableReason} />
        ) : (
          <div className="min-h-0 flex-1">
            <TracePresentationProvider
              presentation={view.presentation}
              preferredObservationId={view.observationId}
              // While the next trace loads, the tree still shows the previous one.
              matchingObservationIds={
                detail.data?.id === selected.traceId
                  ? matchingObservationIds
                  : null
              }
            >
              <TraceDetailBody
                trace={detail.data}
                rootIOStatus={detail.rootIOStatus}
                context="peek"
                truncatedAtObservations={detail.truncatedAtObservations}
                isPlaceholderData={detail.isPlaceholderData}
                keySuffix={sampleTraceId}
                header={{
                  variant: "page",
                  headerProps: {
                    title: traceName,
                    itemType: "TRACE",
                  },
                }}
              />
            </TracePresentationProvider>
          </div>
        )}
      </div>
    </div>
  );
}
