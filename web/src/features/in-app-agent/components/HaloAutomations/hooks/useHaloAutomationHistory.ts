import { api, type RouterInputs } from "@/src/utils/api";

type Inputs = RouterInputs["inAppAgent"]["automations"];

export function useHaloAutomationHistory(
  input: Inputs["history"],
  enabled: boolean,
) {
  return api.inAppAgent.automations.history.useInfiniteQuery(input, {
    getNextPageParam: (page) => page.nextCursor,
    refetchInterval: 5_000,
    enabled,
  });
}
