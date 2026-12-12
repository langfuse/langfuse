import { useEffect, useRef, useState } from "react";

import type {
  EarlySetupOutcome,
  SetupPageName,
} from "@/src/features/onboarding/tracingSetup/tracingSetupAnalytics";
import { usePostHogClientCapture } from "@/src/features/posthog-analytics/usePostHogClientCapture";
import { useQueryProject } from "@/src/features/projects/hooks";
import { api } from "@/src/utils/api";
import { tracingPageView, type TracingPageView } from "../fns/tracingPageView";

/** 99% of the check's "yes" answers took ClickHouse under 1.1 s (Cloud US and EU, November to December 2026), so about 1 in 100 first answers for a project with traces shows the onboarding before the table. */
const EARLY_ONBOARDING_AFTER_MS = 1_200;

const checkOutcome = (
  isError: boolean,
  hasTracingConfigured: boolean | undefined,
): EarlySetupOutcome => {
  if (isError) return "checkFailed";
  return hasTracingConfigured ? "table" : "noTraces";
};

/** What a tracing page renders while and after the first-trace check runs; the check repeats every 10 s until the project has traces. */
export function useTracingPageView(
  projectId: string,
  pageName: SetupPageName,
): TracingPageView {
  const { project } = useQueryProject();
  const {
    data: hasTracingConfigured,
    isPending,
    isError,
  } = api.traces.hasTracingConfigured.useQuery(
    { projectId },
    {
      enabled: !!projectId,
      trpc: { context: { skipBatch: true } },
      // The session's flag skips the check, and its polling, for a project already known to have traces.
      refetchInterval: project?.hasTraces ? false : 10_000,
      initialData: project?.hasTraces ? true : undefined,
      staleTime: project?.hasTraces ? Infinity : 0,
    },
  );
  const isWaitOver = useCheckWait({
    projectId,
    pageName,
    isPending,
    outcome: checkOutcome(isError, hasTracingConfigured),
  });
  return tracingPageView({ isPending, hasTracingConfigured, isWaitOver });
}

/** Whether this project's first answer has taken longer than the wait; when such an answer lands, one event says how the early setup ended. */
function useCheckWait(check: {
  projectId: string;
  pageName: SetupPageName;
  isPending: boolean;
  outcome: EarlySetupOutcome;
}) {
  const { projectId, pageName, isPending, outcome } = check;
  const capture = usePostHogClientCapture();
  const [waitOverFor, setWaitOverFor] = useState<string | null>(null);
  const startedAt = useRef(0);
  useEffect(() => {
    if (!isPending) return;
    startedAt.current = performance.now();
    const timer = setTimeout(
      () => setWaitOverFor(projectId),
      EARLY_ONBOARDING_AFTER_MS,
    );
    return () => clearTimeout(timer);
  }, [isPending, projectId]);
  useEffect(() => {
    if (isPending || waitOverFor !== projectId) return;
    setWaitOverFor(null);
    capture("onboarding:tracing_setup_early_resolved", {
      pageName,
      outcome,
      checkMs: Math.round(performance.now() - startedAt.current),
    });
  }, [isPending, waitOverFor, projectId, pageName, outcome, capture]);
  return waitOverFor === projectId;
}
