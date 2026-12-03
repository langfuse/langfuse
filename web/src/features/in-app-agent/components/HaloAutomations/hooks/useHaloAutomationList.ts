import { api } from "@/src/utils/api";
import type { RouterInputs } from "@/src/utils/api";

type Inputs = RouterInputs["inAppAgent"]["automations"];

export function useHaloAutomationList(input: Inputs["list"]) {
  const list = api.inAppAgent.automations.list.useQuery(input, {
    refetchInterval: 5_000,
  });
  if (list.error)
    return { status: "error", error: list.error.message } as const;
  if (!list.data) return { status: "loading" } as const;
  return { status: "success", data: list.data } as const;
}
