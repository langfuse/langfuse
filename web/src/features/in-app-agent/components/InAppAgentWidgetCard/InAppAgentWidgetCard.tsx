import { useMemo, useState } from "react";
import { useRouter } from "next/router";
import { ErrorBoundary } from "@sentry/nextjs";
import { RefreshCw } from "@langfuse/icons";
import { TimeRangePicker } from "@/src/components/date-picker";
import { IconButton } from "@/src/components/design-system/IconButton/IconButton";
import { Spinner } from "@/src/components/design-system/Spinner/Spinner";
import { WidgetChartCard } from "@/src/features/widgets/components/WidgetChartCard";
import { type WidgetPayload } from "@/src/features/mcp/core/widget-payload";
import {
  DEFAULT_WIDGET_TIME_RANGE,
  type WidgetTimeRange,
} from "@/src/features/mcp/core/widget-time-ranges";
import { RichWidgetChart } from "@/src/features/mcp/views/widget/RichWidgetChart";
import {
  toPickerTimeRange,
  toWidgetTimeRange,
} from "@/src/features/mcp/views/widget/timeRanges";
import { toChartProps } from "@/src/features/mcp/views/widget/toChartProps";
import { parseToolArguments } from "@/src/features/in-app-agent/widgets/widgetPayload";
import { DASHBOARD_AGGREGATION_OPTIONS } from "@/src/utils/date-range-utils";
import { api } from "@/src/utils/api";

const LOADING = { type: "loading", progress: { type: "spinner" } } as const;

const tryChartProps = (payload: WidgetPayload) => {
  try {
    return toChartProps(payload);
  } catch {
    return undefined;
  }
};

const unavailableCard = (message: string, onRetry?: () => void) => (
  <WidgetChartCard
    title="Widget unavailable"
    content={{ type: "error", message, onRetry }}
  />
);

/**
 * A `renderWidget` result drawn from its `_meta.widget` with the dashboard's
 * chart card. The toolbar redraws it via `inAppAgent.renderWidget`; the model
 * is not told about these redraws.
 */
export function InAppAgentWidgetCard({
  payload: initialPayload,
  toolArgs,
}: {
  /** The `_meta.widget` of the model's `renderWidget` call. */
  payload: WidgetPayload;
  /** The call's arguments, as the drawer holds them: a JSON string. */
  toolArgs: string;
}) {
  const router = useRouter();
  const projectId =
    typeof router.query.projectId === "string"
      ? router.query.projectId
      : undefined;
  const toolArguments = useMemo(() => parseToolArguments(toolArgs), [toolArgs]);

  const [rerendered, setRerendered] = useState<WidgetPayload | null>(null);
  const [pendingRange, setPendingRange] = useState<WidgetTimeRange | null>(
    null,
  );
  const rerender = api.inAppAgent.renderWidget.useMutation();

  const payload = rerendered ?? initialPayload;
  const timeRange: WidgetTimeRange =
    pendingRange ??
    (typeof payload.timeRange === "object"
      ? payload.timeRange
      : { range: DEFAULT_WIDGET_TIME_RANGE });
  const busy = rerender.isPending;
  const canRerender = !!projectId && !!toolArguments;

  const draw = (next: WidgetTimeRange) => {
    if (!projectId || !toolArguments) {
      return;
    }
    setPendingRange(next);
    rerender.mutate(
      { projectId, toolArguments, timeRange: next },
      {
        onSuccess: ({ widget }) => {
          setRerendered(widget);
        },
        onSettled: () => {
          setPendingRange(null);
        },
      },
    );
  };

  return (
    // Chart rows are project data: keep them out of session replay.
    <div className="text-foreground ph-no-capture my-1.5 min-w-0">
      {canRerender && payload.rich?.definition.kind !== "markdown" && (
        <WidgetToolbar
          timeRange={timeRange}
          earliestTimestamp={payload.earliestTimestamp}
          busy={busy}
          onTimeRangeChange={draw}
        />
      )}
      {rerender.error ? (
        unavailableCard(rerender.error.message, () => {
          draw(timeRange);
        })
      ) : (
        <WidgetBody
          payload={payload}
          loading={busy}
          onRefresh={() => {
            draw(timeRange);
          }}
        />
      )}
    </div>
  );
}

function WidgetBody({
  payload,
  loading,
  onRefresh,
}: {
  payload: WidgetPayload;
  loading: boolean;
  onRefresh: () => void;
}) {
  const stale = unavailableCard(
    "This chart was drawn by an older version and can no longer be shown. Refresh to draw it again.",
    onRefresh,
  );

  if (payload.rich) {
    return (
      <ErrorBoundary fallback={() => stale}>
        <RichWidgetChart
          payload={payload}
          rich={payload.rich}
          loading={loading}
          onRefresh={onRefresh}
        />
      </ErrorBoundary>
    );
  }

  const chartProps = tryChartProps(payload);
  if (!chartProps) {
    return stale;
  }

  return (
    <ErrorBoundary fallback={() => stale}>
      <WidgetChartCard
        {...chartProps}
        title={payload.name}
        description={payload.description || payload.timeRangeLabel}
        content={loading ? LOADING : undefined}
      />
    </ErrorBoundary>
  );
}

/** The dashboard's time range picker and a refresh button above the card. */
function WidgetToolbar({
  timeRange,
  earliestTimestamp,
  busy,
  onTimeRangeChange,
}: {
  timeRange: WidgetTimeRange;
  earliestTimestamp: string | undefined;
  busy: boolean;
  onTimeRangeChange: (timeRange: WidgetTimeRange) => void;
}) {
  // The picker resets an unfinished calendar selection whenever its value
  // changes identity, so the value only changes with the window itself.
  const rangeKey = JSON.stringify(timeRange);
  const pickerTimeRange = useMemo(
    () => toPickerTimeRange(JSON.parse(rangeKey) as WidgetTimeRange),
    [rangeKey],
  );

  return (
    <div className="flex items-center gap-1 pb-2">
      <TimeRangePicker
        className="my-0 min-w-0"
        triggerClassName="px-2"
        timeRange={pickerTimeRange}
        timeRangePresets={DASHBOARD_AGGREGATION_OPTIONS}
        disabled={
          earliestTimestamp
            ? { before: new Date(earliestTimestamp) }
            : undefined
        }
        onTimeRangeChange={(next) => {
          onTimeRangeChange(toWidgetTimeRange(next));
        }}
      />
      {busy ? (
        <span
          role="status"
          aria-label="Updating chart"
          title="Updating chart"
          className="flex size-8 items-center justify-center"
        >
          <Spinner size="sm" variant="muted" />
        </span>
      ) : (
        <IconButton
          icon={RefreshCw}
          label="Refresh"
          onClick={() => {
            onTimeRangeChange(timeRange);
          }}
        />
      )}
    </div>
  );
}
