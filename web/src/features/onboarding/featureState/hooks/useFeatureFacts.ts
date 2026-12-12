/* oxlint-disable no-implicit-coercion -- baseline before rule enablement */
import { useReadPath } from "@/src/features/events/hooks/useReadPath";
import { api } from "@/src/utils/api";
import { featureFacts } from "../fns/featureFacts";
import type { FeatureFacts, FeatureName } from "../types";
import { useHasTracingData } from "./useHasTracingData";

/** The page's own check, as each page asked it before: every 10 s, on its own request. */
const pageCheckOptions = (isEnabled: boolean) => ({
  enabled: isEnabled,
  trpc: { context: { skipBatch: true } },
  refetchInterval: 10_000,
});

/** What a feature page knows: its own data check, unchanged, and the tracing check it needs to tell "no traces" from "traces without ids". */
export function useFeatureFacts(
  feature: FeatureName,
  projectId: string,
): { facts: FeatureFacts; retry: () => void } {
  const { isV4 } = useReadPath();
  const isSessions = !!projectId && feature === "sessions";
  const isUsers = !!projectId && feature === "users";
  const sessions = api.sessions.hasAny.useQuery(
    { projectId },
    pageCheckOptions(isSessions && !isV4),
  );
  const sessionsFromEvents = api.sessions.hasAnyFromEvents.useQuery(
    { projectId },
    pageCheckOptions(isSessions && isV4),
  );
  const users = api.users.hasAny.useQuery(
    { projectId },
    pageCheckOptions(isUsers && !isV4),
  );
  const usersFromEvents = api.users.hasAnyFromEvents.useQuery(
    { projectId },
    pageCheckOptions(isUsers && isV4),
  );
  const tracing = useHasTracingData(projectId);

  const pageCheck = {
    sessions: isV4 ? sessionsFromEvents : sessions,
    users: isV4 ? usersFromEvents : users,
  }[feature];
  return {
    facts: featureFacts({
      feature: { answer: pageCheck.data, isError: pageCheck.isError },
      tracing,
    }),
    retry: () => {
      if (pageCheck.isError) pageCheck.refetch();
      if (tracing.isError) tracing.retry();
    },
  };
}
