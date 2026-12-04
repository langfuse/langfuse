import { useMemo, useRef, useState } from "react";
import { useRouter } from "next/router";
import { type WidgetPayload } from "@/src/features/mcp/core/widget-payload";
import {
  DEFAULT_WIDGET_TIME_RANGE,
  type WidgetTimeRange,
} from "@/src/features/mcp/core/widget-time-ranges";
import { parseToolArguments } from "@/src/features/in-app-agent/widgets/widgetPayload";
import { api } from "@/src/utils/api";

/**
 * Redraws a drawer `renderWidget` chart for another time range via
 * `inAppAgent.renderWidget`. Only the latest request's result is applied, and
 * the picked range is kept when it fails, so a retry redraws that range.
 */
export function useInAppAgentWidgetRedraw(
  initialPayload: WidgetPayload,
  toolArgs: string,
) {
  const router = useRouter();
  const projectId =
    typeof router.query.projectId === "string"
      ? router.query.projectId
      : undefined;
  const toolArguments = useMemo(() => parseToolArguments(toolArgs), [toolArgs]);

  const [redrawn, setRedrawn] = useState<WidgetPayload | null>(null);
  const [pickedRange, setPickedRange] = useState<WidgetTimeRange | null>(null);
  const [error, setError] = useState<string | null>(null);
  const latestRequest = useRef(0);
  const mutation = api.inAppAgent.renderWidget.useMutation();

  const payload = redrawn ?? initialPayload;
  const timeRange: WidgetTimeRange =
    pickedRange ??
    (typeof payload.timeRange === "object"
      ? payload.timeRange
      : { range: DEFAULT_WIDGET_TIME_RANGE });

  const draw = (next: WidgetTimeRange) => {
    if (!projectId || !toolArguments) {
      return;
    }
    const request = ++latestRequest.current;
    setPickedRange(next);
    setError(null);
    mutation.mutate(
      { projectId, toolArguments, timeRange: next },
      {
        onSuccess: ({ widget }) => {
          if (request === latestRequest.current) {
            setRedrawn(widget);
          }
        },
        onError: (mutationError) => {
          if (request === latestRequest.current) {
            setError(mutationError.message);
          }
        },
      },
    );
  };

  return {
    payload,
    timeRange,
    busy: mutation.isPending,
    error,
    canRedraw: !!projectId && !!toolArguments,
    draw,
  };
}
