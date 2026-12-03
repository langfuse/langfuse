import { api } from "@/src/utils/api";
import type { RouterInputs } from "@/src/utils/api";

type Inputs = RouterInputs["inAppAgent"]["automations"];

export function useHaloAutomationEditorQueries(input: Inputs["preview"]) {
  return {
    preview: api.inAppAgent.automations.preview.useQuery(input),
    capabilities: api.inAppAgent.automations.capabilities.useQuery({
      projectId: input.projectId,
    }),
  };
}
