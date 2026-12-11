import { InAppAgentWidgetCard } from "./InAppAgentWidgetCard/InAppAgentWidgetCard";
import { useState } from "react";
import { ChevronRight } from "@langfuse/icons";
import { Spinner } from "@/src/components/design-system/Spinner/Spinner";
import { Tag } from "@/src/components/design-system/Tag/Tag";
import { cn } from "@/src/utils/tailwind";
import { InAppAgentMessage } from "./InAppAgentMessage";
import { InAppAgentQuestionnaireSummary } from "./InAppAgentQuestionnaireSummary/InAppAgentQuestionnaireSummary";
import { getInAppAgentActivityProgressLabel } from "./utils/utils";
import type { buildConversationDisplayItems } from "../fns/buildConversationDisplayItems";
import { getInAppAgentPageContext } from "../pageContext";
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
  stepCount,
}: {
  durationSeconds: number | null;
  outcome: SettledActivityOutcome;
  stepCount: number;
}) {
  const duration =
    durationSeconds === null ? null : formatWorkedDuration(durationSeconds);

  if (outcome === "stopped") {
    return duration ? `Stopped after ${duration}` : "Stopped";
  }

  if (outcome === "failed") {
    return duration ? `Failed after ${duration}` : "Failed";
  }

  if (stepCount > 0) {
    const steps = `${stepCount} ${stepCount === 1 ? "step" : "steps"}`;
    return duration ? `${steps} · ${duration}` : steps;
  }

  return duration ? `Worked for ${duration}` : "Activity";
}

function getActivityGroupLabel({
  durationSeconds,
  isAwaitingApproval,
  isInProgress,
  outcome,
  stepCount,
  toolNames,
}: {
  durationSeconds: number | null;
  isAwaitingApproval: boolean;
  isInProgress: boolean;
  outcome: SettledActivityOutcome;
  stepCount: number;
  toolNames: string[];
}) {
  if (!isInProgress) {
    return getSettledActivityGroupLabel({
      durationSeconds,
      outcome,
      stepCount,
    });
  }

  // The run has stopped and owes the user a decision, so it must not keep
  // narrating the last thing it did.
  if (isAwaitingApproval) {
    return "Waiting for your approval…";
  }

  // Names the step in hand where the run has one to name.
  return toolNames.length > 0
    ? getInAppAgentActivityProgressLabel(toolNames)
    : "Working on it";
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
  // One step per row the open drawer lists.
  const stepCount = messages.reduce(
    (count, message) =>
      count +
      (message.content.type === "toolGroup" ? message.content.tools.length : 1),
    0,
  );
  const label = getActivityGroupLabel({
    durationSeconds,
    isAwaitingApproval,
    isInProgress,
    outcome,
    stepCount,
    toolNames,
  });
  const chevron = (
    <ChevronRight
      aria-hidden="true"
      size="sm"
      color="tertiary"
      __rawClassName={cn("transition-transform", isOpen && "rotate-90")}
    />
  );

  return (
    <div className="w-full">
      <button
        type="button"
        aria-expanded={isOpen}
        aria-label={label}
        className={cn(
          "focus-visible:ring-ring flex w-full items-center py-1 text-left outline-none focus-visible:ring-2",
          isInProgress
            ? "text-foreground-secondary gap-2 text-sm"
            : "text-muted-foreground gap-1.5 text-xs",
        )}
        onClick={() => {
          setIsOpen((open) => !open);
        }}
      >
        {isInProgress ? null : chevron}
        {/* Nothing is happening while we wait on the user, so no spinner. */}
        {isInProgress && !isAwaitingApproval ? (
          <Spinner size="xxs" variant="primary" />
        ) : null}
        <span>{label}</span>
        {isInProgress ? chevron : null}
      </button>
      {isOpen && hasDetails ? (
        // One row per step along a guide line: what finished, then what runs.
        <div
          className={cn(
            "border-border mt-1 mb-1 ml-1.5 flex flex-col gap-2.5 border-l py-0.5 pl-4",
            isCompact && "pl-3.5",
          )}
        >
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
  describePage,
}: {
  displayItems: ReturnType<typeof buildConversationDisplayItems>;
  isExpanded: boolean;
  isAwaitingApproval?: boolean;
  isConversationInteractionDisabled?: boolean;
  activityOutcome?: SettledActivityOutcome;
  onSubmitFeedback?: InAppAgentWindowProps["onSubmitFeedback"];
  describePage?: InAppAgentWindowProps["describePage"];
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
    <ol
      className={cn(
        "flex w-full flex-col gap-2",
        displayItems.length > 0 && "pb-4",
      )}
    >
      {displayItems.map((item, index) => {
        if (item.type === "user") {
          const askedFromTag = item.message.askedFrom
            ? getInAppAgentPageContext(
                item.message.askedFrom,
                describePage?.(item.message.askedFrom),
              ).tag
            : undefined;

          return (
            <li
              key={item.message.id}
              className={cn(
                "ml-auto flex w-fit max-w-5/6 flex-col items-end gap-1.5",
                item.hasPreviousMessage && "mt-5",
              )}
            >
              <InAppAgentMessage
                role={item.message.role}
                content={item.message.content}
                isCompact={!isExpanded}
              />
              {askedFromTag ? (
                <p className="flex max-w-full">
                  <span className="sr-only">Asked from </span>
                  <Tag text={askedFromTag.label} icon={askedFromTag.icon} />
                </p>
              ) : null}
            </li>
          );
        }

        if (item.type === "activity") {
          return (
            <li
              key={item.key}
              className={cn("w-full", item.followsUser && "mt-4")}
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
            className={cn("w-full", item.followsUser && "mt-4")}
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
