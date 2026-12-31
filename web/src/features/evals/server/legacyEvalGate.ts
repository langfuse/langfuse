import { env } from "@/src/env.mjs";
import { InvalidRequestError, JobConfigState } from "@langfuse/shared";
import { isLegacyEvalTarget } from "@/src/features/evals/utils/typeHelpers";
import { isNewLegacyEvalAllowed } from "@/src/features/evals/utils/legacyEvalGate";

const isLegacyEvalSetupAllowed = () =>
  isNewLegacyEvalAllowed({
    v4WriteMode: env.LANGFUSE_MIGRATION_V4_WRITE_MODE,
    isLangfuseCloud: Boolean(env.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION),
  });

/**
 * Server-side guard mirroring the UI capability hook: reject creating a *new*
 * legacy-target (trace/dataset) evaluator on deployments where the legacy
 * experience is disabled. Non-legacy targets are unaffected; updates to
 * existing evaluators go through `assertCanUpdateLegacyEvalJob`.
 */
export function assertCanCreateLegacyEvalJob(params: { target: string }): void {
  const { target } = params;
  if (!isLegacyEvalTarget(target)) return;

  if (!isLegacyEvalSetupAllowed()) {
    throw new InvalidRequestError(
      "Legacy trace and dataset evaluators are no longer available. Create an observation- or experiment-level evaluator instead.",
    );
  }
}

/**
 * Server-side guard for updates to an existing legacy-target (trace/dataset)
 * evaluator. Pausing is always allowed. Any other change, editing or
 * re-activating, amounts to setting up a legacy eval again, so it follows the
 * same deployment rule as `assertCanCreateLegacyEvalJob`. Deletion is a
 * separate procedure and is never gated.
 */
export function assertCanUpdateLegacyEvalJob(params: {
  target: string;
  update: Record<string, unknown>;
}): void {
  const { target, update } = params;
  if (!isLegacyEvalTarget(target)) return;

  const isPauseOnly = Object.entries(update).every(
    ([key, value]) =>
      value === undefined ||
      (key === "status" && value === JobConfigState.INACTIVE),
  );
  if (isPauseOnly || isLegacyEvalSetupAllowed()) return;

  throw new InvalidRequestError(
    "Legacy trace and dataset evaluators can no longer be edited or reactivated. Pause or delete this evaluator, or upgrade it to an observation- or experiment-level evaluator.",
  );
}
