import type { ObservationType } from "@langfuse/shared";

export function getDefaultObservationTypes(
  defaults: ObservationType[],
  {
    promptName,
    promptVersion,
  }: { promptName?: string; promptVersion?: number },
): ObservationType[] {
  return promptName || promptVersion ? [...defaults, "SPAN"] : defaults;
}
