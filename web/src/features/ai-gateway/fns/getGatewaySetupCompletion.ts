export type GatewaySetupCompletionStep =
  | "ingestion"
  | "credential"
  | "budgets"
  | "api_key";

export type GatewaySetupCompletion = {
  completedCount: number;
  totalCount: number;
  /** The first step that is not done yet; null once all are. */
  nextStep: GatewaySetupCompletionStep | null;
  /** Started but not finished: the state in which an admin is asked to continue. */
  isInProgress: boolean;
};

/**
 * Setup progress from saved state only, so it is the same for every admin on
 * every device. The team invite step leaves nothing saved and is not counted;
 * budgets are not counted when gateway traffic is not recorded, because they
 * cannot be set then.
 */
export function getGatewaySetupCompletion(state: {
  isConfigComplete: boolean;
  isRecording: boolean;
  hasConnection: boolean;
  hasSpendLimits: boolean;
  hasApiKey: boolean;
}): GatewaySetupCompletion {
  const steps: Array<{ step: GatewaySetupCompletionStep; isDone: boolean }> = [
    { step: "ingestion", isDone: state.isConfigComplete },
    { step: "credential", isDone: state.hasConnection },
    ...(state.isRecording
      ? [{ step: "budgets" as const, isDone: state.hasSpendLimits }]
      : []),
    { step: "api_key", isDone: state.hasApiKey },
  ];
  const completedCount = steps.filter((step) => step.isDone).length;

  return {
    completedCount,
    totalCount: steps.length,
    nextStep: steps.find((step) => !step.isDone)?.step ?? null,
    isInProgress: completedCount > 0 && completedCount < steps.length,
  };
}
