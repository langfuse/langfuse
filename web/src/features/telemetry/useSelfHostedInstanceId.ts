import { api } from "@/src/utils/api";

export type SelfHostedInstanceIdState =
  | { status: "loading" }
  | { status: "available"; instanceId: string }
  | { status: "telemetry-disabled" }
  | { status: "not-assigned" }
  | { status: "error" };

/** Explains why no instance id is shown. */
export function describeMissingInstanceId(
  state: Exclude<SelfHostedInstanceIdState, { status: "available" }>,
) {
  switch (state.status) {
    case "loading":
      return "Loading instance ID";
    case "telemetry-disabled":
      return "Telemetry is disabled";
    case "not-assigned":
      return "Assigned after the first telemetry run";
    case "error":
      return "Could not load instance ID";
  }
}

/** The id this self-hosted deployment reports telemetry under. Call only on self-hosted deployments. */
export function useSelfHostedInstanceId(): SelfHostedInstanceIdState {
  const query = api.telemetry.instanceId.useQuery(undefined, {
    staleTime: Infinity,
    refetchOnWindowFocus: false,
    throwOnError: false,
  });
  if (query.isPending) return { status: "loading" };
  if (query.isError) return { status: "error" };
  return query.data;
}
