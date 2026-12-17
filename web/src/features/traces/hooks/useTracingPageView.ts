import { useEffect, useState } from "react";

import type {
  EarlySetupOutcome,
  SetupPageName,
} from "@/src/features/onboarding/tracingSetup/tracingSetupAnalytics";
import {
  selectVisit,
  useSetupVisitStore,
} from "@/src/features/onboarding/tracingSetup/store/setupVisitStore";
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

/** Whether this project's first answer has taken longer than the wait, counted from when any tracing page first saw the check run; when such an answer lands, one event says how the early setup ended. */
function useCheckWait(check: {
  projectId: string;
  pageName: SetupPageName;
  isPending: boolean;
  outcome: EarlySetupOutcome;
}) {
  const { projectId, pageName, isPending, outcome } = check;
  const capture = usePostHogClientCapture();
  const startedAt = useSetupVisitStore(
    (store) => selectVisit(projectId)(store).checkStartedAt,
  );
  const { startCheck, endCheck } = useSetupVisitStore((store) => store.actions);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!isPending || !projectId) return;
    startCheck(projectId, Date.now());
    const began =
      selectVisit(projectId)(useSetupVisitStore.getState()).checkStartedAt ??
      Date.now();
    const remaining = began + EARLY_ONBOARDING_AFTER_MS - Date.now();
    // another page, or the project's earlier visit, already waited it out
    if (remaining <= 0) {
      setNow(Date.now());
      return;
    }
    const timer = setTimeout(() => setNow(Date.now()), remaining);
    return () => clearTimeout(timer);
  }, [isPending, projectId, startCheck]);
  useEffect(() => {
    if (isPending || startedAt === null) return;
    endCheck(projectId);
    const checkMs = Date.now() - startedAt;
    if (checkMs < EARLY_ONBOARDING_AFTER_MS) return;
    capture("onboarding:tracing_setup_early_resolved", {
      pageName,
      outcome,
      checkMs,
    });
  }, [isPending, startedAt, projectId, pageName, outcome, endCheck, capture]);
  return (
    isPending &&
    startedAt !== null &&
    now - startedAt >= EARLY_ONBOARDING_AFTER_MS
  );
}
