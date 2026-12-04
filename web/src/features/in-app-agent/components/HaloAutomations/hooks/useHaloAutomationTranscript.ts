import { api } from "@/src/utils/api";
import type { RouterInputs } from "@/src/utils/api";

type Inputs = RouterInputs["inAppAgent"]["automations"];

export function useHaloAutomationTranscript(
  input: Inputs["transcript"],
  enabled: boolean,
) {
  return api.inAppAgent.automations.transcript.useQuery(input, {
    retry: false,
    enabled,
    refetchInterval: ({ state }) => (state.data?.isRunning ? 2_000 : false),
  });
}
