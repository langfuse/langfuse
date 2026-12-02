import { useCallback, useLayoutEffect, useRef } from "react";
import type { CaptureOptions } from "posthog-js";
import { useQueryProject } from "@/src/features/projects/hooks";
import { usePostHogClientCapture } from "@/src/features/posthog-analytics/usePostHogClientCapture";

type Capture = ReturnType<typeof usePostHogClientCapture>;
type UntypedCapture = (
  event: string,
  properties?: object | null,
  options?: CaptureOptions,
) => void;

/** PostHog capture that adds the route's project and its organization to every event. */
export function useEvalCapture(): Capture {
  const capture = usePostHogClientCapture() as UntypedCapture;
  const { project, organization } = useQueryProject();
  const projectId = project?.id;
  const orgId = organization?.id;
  // Read at call time: callers such as the onboarding helper keep the first callback.
  const ids = useRef({ projectId, orgId });
  useLayoutEffect(() => {
    ids.current = { projectId, orgId };
  }, [projectId, orgId]);
  const captureWithIds = useCallback<UntypedCapture>(
    (event, properties, options) =>
      capture(event, { ...properties, ...ids.current }, options),
    [capture],
  );
  return captureWithIds as Capture;
}
