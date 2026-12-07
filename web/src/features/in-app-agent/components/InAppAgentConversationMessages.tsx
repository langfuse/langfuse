import { InAppAgentWidgetCard } from "./InAppAgentWidgetCard/InAppAgentWidgetCard";
import { useState } from "react";
import { ChevronRight } from "@langfuse/icons";
import textShimmerStyles from "@/src/components/ui/text-shimmer.module.css";
import { cn } from "@/src/utils/tailwind";
import { InAppAgentMessage } from "./InAppAgentMessage";
import { InAppAgentQuestionnaireSummary } from "./InAppAgentQuestionnaireSummary/InAppAgentQuestionnaireSummary";
import { getInAppAgentActivityProgressLabel } from "./utils/utils";
import type { buildConversationDisplayItems } from "../fns/buildConversationDisplayItems";
import type { SettledActivityOutcome } from "../lib/backgroundExecutionSession";
import type {
  InAppAgentWindowMessage,
  InAppAgentWindowProps,
} from "./InAppAgentWindow";

function formatWorkedDuration(totalSeconds: number) {
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;

  if (hours > 0) {
    const parts = [`${hours}h`];
    if (minutes > 0) {
      parts.push(`${minutes}m`);
    }
    if (seconds > 0) {
      parts.push(`${seconds}s`);
    }
    return parts.join(" ");
  }

  if (minutes > 0) {
    return seconds > 0 ? `${minutes}m ${seconds}s` : `${minutes}m`;
  }

  return `${totalSeconds}s`;
}

function getSettledActivityGroupLabel({
  durationSeconds,
  outcome,
}: {
  durationSeconds: number | null;
  outcome: SettledActivityOutcome;
}) {
  const duration =
    durationSeconds === null ? null : formatWorkedDuration(durationSeconds);

  if (outcome === "stopped") {
    return duration ? `Stopped after ${duration}` : "Stopped";
  }

  if (outcome === "failed") {
    return duration ? `Failed after ${duration}` : "Failed";
  }

  return duration ? `Worked for ${duration}` : "Activity";
}

function getActivityGroupLabel({
  durationSeconds,
  hasDetails,
  isAwaitingApproval,
  isInProgress,
  outcome,
  toolNames,
}: {
  durationSeconds: number | null;
  hasDetails: boolean;
  isAwaitingApproval: boolean;
  isInProgress: boolean;
  outcome: SettledActivityOutcome;
  toolNames: string[];
}) {
  if (!isInProgress) {
    return getSettledActivityGroupLabel({ durationSeconds, outcome });
  }

  // The run has stopped and owes the user a decision, so it must not keep
  // narrating the last thing it did.
  if (isAwaitingApproval) {
    return "Waiting for your approval…";
  }

  return hasDetails
    ? getInAppAgentActivityProgressLabel(toolNames)
    : "There for you in a second…";
}

function AssistantActivityGroup({
  endTimestamp,
  isAwaitingApproval,
  isCompact,
  isInProgress,
  messages,
  outcome,
  startTimestamp,
}: {
  endTimestamp?: number;
  isAwaitingApproval: boolean;
  isCompact: boolean;
  isInProgress: boolean;
  messages: InAppAgentWindowMessage[];
  outcome: SettledActivityOutcome;
  startTimestamp?: number;
}) {
  const hasDetails = messages.length > 0;
  const [isOpen, setIsOpen] = useState(false);
  const durationSeconds =
    startTimestamp !== undefined && endTimestamp !== undefined
      ? Math.max(1, Math.round((endTimestamp - startTimestamp) / 1_000))
      : null;
  const toolNames = messages.flatMap((message) =>
    message.content.type === "toolGroup"
      ? message.content.tools.map((tool) => tool.name)
      : [],
  );
  const label = getActivityGroupLabel({
    durationSeconds,
    hasDetails,
    isAwaitingApproval,
    isInProgress,
    outcome,
    toolNames,
  });

  return (
    <div className="w-full">
      <button
        type="button"
        aria-expanded={isOpen}
        aria-label={label}
        className={cn(
          "text-muted-foreground focus-visible:ring-ring flex w-full items-center gap-1 py-1 text-left outline-none focus-visible:ring-2",
          isCompact ? "text-[0.775rem]" : "text-sm",
        )}
        onClick={() => {
          setIsOpen((open) => !open);
        }}
      >
        {/* Nothing is happening while we wait on the user, so hold the shimmer. */}
        <span
          className={cn(
            isInProgress &&
              !isAwaitingApproval &&
              textShimmerStyles.textShimmer,
          )}
        >
          {label}
        </span>
        <ChevronRight
          aria-hidden="true"
          size="base"
          color="tertiary"
          __rawClassName={cn(
            "translate-y-px transition-transform",
            isOpen && "rotate-90",
          )}
        />
      </button>
      {isOpen && hasDetails ? (
        <div className="flex flex-col gap-1 pt-2 pb-1">
          {messages.map((message) => (
            <InAppAgentMessage
              key={message.id}
              role={message.role}
              content={message.content}
              isCompact={isCompact}
              isFinalAnswer={false}
            />
          ))}
        </div>
      ) : null}
    </div>
  );
}

export function InAppAgentConversationMessages({
  displayItems,
  isExpanded,
  isAwaitingApproval = false,
  isConversationInteractionDisabled = false,
  activityOutcome,
  onSubmitFeedback,
}: {
  displayItems: ReturnType<typeof buildConversationDisplayItems>;
  isExpanded: boolean;
  isAwaitingApproval?: boolean;
  isConversationInteractionDisabled?: boolean;
  activityOutcome?: SettledActivityOutcome;
  onSubmitFeedback?: InAppAgentWindowProps["onSubmitFeedback"];
}) {
  const lastUserIndex = displayItems.findLastIndex(
    (item) => item.type === "user",
  );
  // activityOutcome is for the latest turn. If that turn never produced an
  // activity group (failed or cancelled before the first assistant token),
  // do not stamp the outcome onto an earlier turn.
  const lastSettledActivityIndex = displayItems.findLastIndex(
    (item, index) =>
      item.type === "activity" && !item.isInProgress && index > lastUserIndex,
  );
  return (
    <ol className="flex w-full flex-col gap-1 pb-4">
      {displayItems.map((item, index) => {
        if (item.type === "user") {
          return (
            <li
              key={item.message.id}
              className={cn(
                "ml-auto w-fit max-w-[92%]",
                item.hasPreviousMessage && "mt-3",
              )}
            >
              <InAppAgentMessage
                role={item.message.role}
                content={item.message.content}
                isCompact={!isExpanded}
              />
            </li>
          );
        }

        if (item.type === "activity") {
          return (
            <li
              key={item.key}
              className={cn("w-full", item.followsUser && "mt-3")}
            >
              <AssistantActivityGroup
                messages={item.messages}
                startTimestamp={item.startTimestamp}
                endTimestamp={item.endTimestamp}
                isCompact={!isExpanded}
                isInProgress={item.isInProgress}
                isAwaitingApproval={item.isInProgress && isAwaitingApproval}
                outcome={
                  index === lastSettledActivityIndex
                    ? (activityOutcome ?? "worked")
                    : "worked"
                }
              />
            </li>
          );
        }

        if (item.type === "widget") {
          return (
            <li key={item.key} className="w-full">
              <InAppAgentWidgetCard payload={item.payload} />
            </li>
          );
        }

        if (item.type === "questionnaire") {
          return (
            <li key={item.key} className="w-full">
              <InAppAgentQuestionnaireSummary answers={item.answers} />
            </li>
          );
        }

        const message = item.message;
        const feedbackRunId =
          message.content.type === "text" && item.isFinalAnswer
            ? message.runId
            : undefined;

        return (
          <li
            key={message.id}
            className={cn("w-full", item.followsUser && "mt-3")}
          >
            <InAppAgentMessage
              role={message.role}
              content={message.content}
              isCompact={!isExpanded}
              isFeedbackDisabled={isConversationInteractionDisabled}
              isFinalAnswer={item.isFinalAnswer}
              timestamp={message.timestamp}
              onSubmitFeedback={
                feedbackRunId && onSubmitFeedback
                  ? (params) =>
                      onSubmitFeedback({
                        messageId: message.feedbackMessageId ?? message.id,
                        runId: feedbackRunId,
                        ...params,
                      })
                  : undefined
              }
            />
          </li>
        );
      })}
    </ol>
  );
}
