import type { ManagedTemplate } from "@/src/features/evals/v2/types/templateGallery";

import { managedEvaluatorTemplateService } from "./managedEvaluatorTemplateService";

/**
 * Templates default to traces only when they explicitly opt in via
 * `target: "trace"` because assessing them requires the full trace execution.
 */
export function managedTemplateDefaultsToTraces(
  subject: ManagedTemplate | string,
): boolean {
  const template =
    typeof subject === "string"
      ? managedEvaluatorTemplateService.get(subject)
      : subject;
  return template?.target === "trace";
}
