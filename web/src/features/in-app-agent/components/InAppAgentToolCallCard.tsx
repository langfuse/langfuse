"use client";

import { useState } from "react";
import { Check, Loader2, Wrench } from "@langfuse/icons";
import { Button } from "@/src/components/ui/button";
import { cn } from "@/src/utils/tailwind";
import { InAppAgentToolCallDetails } from "./InAppAgentToolCallDetails";
import {
  isInAppAgentAutoModeTool,
  isInAppAgentBatchToolName,
  type InAppAgentApprovalMode,
} from "@langfuse/shared/in-app-agent";
import {
  getInAppAgentToolDisplayName,
  type InAppAgentToolCallContent,
} from "@/src/features/in-app-agent/components/utils/utils";
import { parseInAppAgentBatchArgs } from "./InAppAgentBatchToolCallDetails";

export function InAppAgentToolCallCard({
  tool,
  isCompact = false,
  isDisabled = false,
  onApproveToolCall,
  onAlwaysAllowToolCall,
  onRejectToolCall,
  approvalMode,
  onApproveWithAutoMode,
}: {
  tool: InAppAgentToolCallContent;
  isCompact?: boolean;
  isDisabled?: boolean;
  onApproveToolCall?: (approvalId: string) => Promise<void>;
  onAlwaysAllowToolCall?: (approvalId: string) => Promise<void>;
  onRejectToolCall?: (approvalId: string) => Promise<void>;
  /** When set, replaces "Always approve" with turning on auto mode. */
  approvalMode?: InAppAgentApprovalMode;
  onApproveWithAutoMode?: (approvalId: string) => Promise<void>;
}) {
  const [activeDecision, setActiveDecision] = useState<
    "once" | "conversation" | "auto" | "reject" | null
  >(null);
  const approval = tool.approval;
  const isApprovalPending = approval?.status === "pending";
  const isApprovalSubmitting = approval?.status === "submitting";
  const isDecisionSubmitting = isApprovalSubmitting || activeDecision !== null;
  const displayName = getInAppAgentToolDisplayName(tool.name);
  const batchStepCount = isInAppAgentBatchToolName(tool.name)
    ? parseInAppAgentBatchArgs(tool.args)?.steps.length
    : undefined;
  const approveLabel =
    batchStepCount !== undefined
      ? `Approve ${batchStepCount} ${batchStepCount === 1 ? "step" : "steps"}?`
      : `Approve ${displayName}?`;
  const usedLabel =
    batchStepCount !== undefined
      ? `Ran ${batchStepCount} ${batchStepCount === 1 ? "step" : "steps"}`
      : `Used ${displayName}`;
  const isAutoModeTool = isInAppAgentAutoModeTool(tool.name);
  const canTurnOnAutoMode =
    approvalMode === "ask" && isAutoModeTool && onApproveWithAutoMode;
  // A batch grant would cover arbitrary future steps, so batches are approved
  // one at a time.
  const showAlwaysAllow =
    onAlwaysAllowToolCall &&
    approvalMode === undefined &&
    batchStepCount === undefined;

  const decide = async (
    decision: NonNullable<typeof activeDecision>,
    handler: ((approvalId: string) => Promise<void>) | undefined,
  ) => {
    if (!approval || !isApprovalPending || isDecisionSubmitting || !handler) {
      return;
    }

    setActiveDecision(decision);
    try {
      await handler(approval.id);
    } finally {
      setActiveDecision(null);
    }
  };

  return (
    <div
      className={cn(
        "bg-card text-foreground border-border rounded-2xl border shadow-xs",
        isCompact
          ? "rounded-xl px-2.5 py-2 text-[0.775rem]"
          : "px-3 py-2.5 text-sm",
      )}
    >
      {approval ? (
        <div className="min-w-0">
          <div className="flex items-center gap-2 text-xs leading-none font-bold">
            <Wrench size="base" color="muted" />
            <span
              className="min-w-0 flex-1 truncate py-0.5"
              title={approveLabel}
            >
              {approveLabel}
            </span>
          </div>
          <div className="mt-2 space-y-2">
            <InAppAgentToolCallDetails tool={tool} />
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                size="sm"
                variant="outline-success"
                className="h-7"
                disabled={
                  isDisabled || isDecisionSubmitting || !onApproveToolCall
                }
                aria-busy={activeDecision === "once"}
                onClick={() => {
                  decide("once", onApproveToolCall).catch(() => undefined);
                }}
              >
                {activeDecision === "once" ? (
                  <Loader2 size="base" __rawClassName="mr-1 animate-spin" />
                ) : (
                  <Check size="base" __rawClassName="mr-1" />
                )}
                Approve
              </Button>
              {canTurnOnAutoMode ? (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-7"
                  title="Also approves most later changes in this conversation"
                  disabled={isDisabled || isDecisionSubmitting}
                  aria-busy={activeDecision === "auto"}
                  onClick={() => {
                    decide("auto", onApproveWithAutoMode).catch(
                      () => undefined,
                    );
                  }}
                >
                  {activeDecision === "auto" ? (
                    <Loader2
                      size="base"
                      color="default"
                      __rawClassName="mr-1 animate-spin"
                    />
                  ) : null}
                  Approve and turn on auto
                </Button>
              ) : null}
              {showAlwaysAllow ? (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-7"
                  title={`Always approve ${displayName} for this conversation`}
                  aria-label="Always approve for this conversation"
                  disabled={isDisabled || isDecisionSubmitting}
                  aria-busy={activeDecision === "conversation"}
                  onClick={() => {
                    decide("conversation", onAlwaysAllowToolCall).catch(
                      () => undefined,
                    );
                  }}
                >
                  {activeDecision === "conversation" ? (
                    <Loader2
                      size="base"
                      color="default"
                      __rawClassName="mr-1 animate-spin"
                    />
                  ) : null}
                  Always approve*
                </Button>
              ) : null}
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-7"
                disabled={
                  isDisabled || isDecisionSubmitting || !onRejectToolCall
                }
                aria-busy={activeDecision === "reject"}
                onClick={() => {
                  decide("reject", onRejectToolCall).catch(() => undefined);
                }}
              >
                {activeDecision === "reject" ? (
                  <Loader2
                    size="base"
                    color="default"
                    __rawClassName="mr-1 animate-spin"
                  />
                ) : null}
                Decline
              </Button>
            </div>
            {showAlwaysAllow ? (
              <p className="text-muted-foreground text-xs">
                * Approves every use of this tool in this conversation.
              </p>
            ) : null}
            {approvalMode === "auto" && !isAutoModeTool ? (
              <p className="text-muted-foreground text-xs">
                Always asks, even in auto mode.
              </p>
            ) : null}
          </div>
        </div>
      ) : (
        <details className="group/tool min-w-0">
          <summary className="flex cursor-pointer list-none items-center gap-2 text-xs leading-none font-bold [&::-webkit-details-marker]:hidden">
            <Wrench size="base" color="muted" />
            <span className="min-w-0 flex-1 truncate py-0.5" title={usedLabel}>
              {usedLabel}
            </span>
            <span className="text-muted-foreground text-xs group-open/tool:hidden">
              Show
            </span>
            <span className="text-muted-foreground hidden text-xs group-open/tool:inline">
              Hide
            </span>
          </summary>
          <div className="mt-2 space-y-2">
            <InAppAgentToolCallDetails tool={tool} />
          </div>
        </details>
      )}
    </div>
  );
}
