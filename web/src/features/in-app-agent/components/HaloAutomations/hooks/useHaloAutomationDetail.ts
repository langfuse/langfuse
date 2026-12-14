import { api, type RouterInputs } from "@/src/utils/api";

export function useHaloAutomationDetail(
  input: RouterInputs["inAppAgent"]["automations"]["detail"],
) {
  return api.inAppAgent.automations.detail.useQuery(input);
}
