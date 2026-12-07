import { InAppAgentRunErrorCode } from "../../features/inAppAgent/types";
import { recordIncrement } from "../../server";
import type { SettledInAppAgentRunStatus } from "../../features/inAppAgent/types";

const RUN_COMPLETED_METRIC = "langfuse.in_app_agent.run.completed";
const RUN_NO_FINAL_TEXT_METRIC = "langfuse.in_app_agent.run.no_final_text";
const RUN_EMPTY_FINAL_TEXT_RETRY_METRIC =
  "langfuse.in_app_agent.run.empty_final_text_retry";

export type InAppAgentLastToolKind = "redirect" | "other" | "none";
export type InAppAgentEmptyFinalTextRetryTrigger =
  | "redirect_without_text"
  | "empty_stop";

/**
 * Record a run reaching a settled state. Call this only after the terminal CAS
 * has committed, so a rolled-back transaction cannot inflate the count.
 *
 * Settledness is the complement of `IN_APP_AGENT_UNSETTLED_RUN_STATUSES` in
 * constants.ts. `AWAITING_APPROVAL` is parked, not settled; emitting on the
 * park would double-count when the parent later becomes SUCCEEDED, FAILED, or
 * CANCELLED.
 *
 * `error_code` is "none" rather than absent so Datadog can group every outcome
 * on one tag key.
 */
export function recordRunTerminalOutcome(params: {
  status: SettledInAppAgentRunStatus;
  errorCode?: InAppAgentRunErrorCode | null;
}): void {
  recordIncrement(RUN_COMPLETED_METRIC, 1, {
    status: params.status,
    error_code: params.errorCode ?? "none",
  });
}

export function recordRunNoFinalText(params: {
  lastTool: InAppAgentLastToolKind;
  finishReason?: string;
  rescued: boolean;
}): void {
  recordIncrement(RUN_NO_FINAL_TEXT_METRIC, 1, {
    last_tool: params.lastTool,
    finish_reason: params.finishReason ?? "unknown",
    rescued: String(params.rescued),
  });
}

export function recordEmptyFinalTextRetry(params: {
  trigger: InAppAgentEmptyFinalTextRetryTrigger;
}): void {
  recordIncrement(RUN_EMPTY_FINAL_TEXT_RETRY_METRIC, 1, {
    trigger: params.trigger,
  });
}
