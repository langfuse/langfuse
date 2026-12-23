import { cva } from "class-variance-authority";
import { Check, CircleAlert, Download, X } from "@langfuse/icons";
import { exportOptions, type BatchExportFileFormat } from "@langfuse/shared";
import { useCallback, useEffect, useRef } from "react";

import {
  DropdownMenu,
  type DropdownMenuItemDefinition,
} from "@/src/components/design-system/DropdownMenu/DropdownMenu";
import { IconButton } from "@/src/components/design-system/IconButton/IconButton";
import { InlineButton } from "@/src/components/design-system/InlineButton/InlineButton";
import { Spinner } from "@/src/components/design-system/Spinner/Spinner";
import { type BatchExportFeedbackState } from "@/src/features/batch-exports/hooks/useBatchExportAction";

const feedbackVariants = cva(
  "focus-visible:ring-ring inline-flex min-h-8 max-w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-xs focus:outline-hidden focus-visible:ring-2",
  {
    variants: {
      intent: {
        pending: "bg-muted text-muted-foreground",
        queued: "bg-light-green text-foreground",
        error: "bg-light-red text-foreground max-w-md",
      },
    },
  },
);

const feedbackIconVariants = cva("inline-flex shrink-0 items-center", {
  variants: {
    intent: {
      queued: "text-dark-green",
      error: "text-dark-red",
    },
  },
});

export type BatchExportButtonProps = {
  feedback: BatchExportFeedbackState;
  disabledReason?: string;
  warningMessage?: string;
  isRowLimitsPending: boolean;
  rowLimitOptions?: number[];
  selectedRowLimit?: number;
  onSelectRowLimit: (limit: number) => void;
  onExport: (format: BatchExportFileFormat) => void;
  onDismissFeedback: () => void;
  onPauseReset?: () => void;
  onResumeReset?: () => void;
};

export function BatchExportButton({
  feedback,
  disabledReason,
  warningMessage,
  isRowLimitsPending,
  rowLimitOptions,
  selectedRowLimit,
  onSelectRowLimit,
  onExport,
  onDismissFeedback,
  onPauseReset,
  onResumeReset,
}: BatchExportButtonProps) {
  const isIdle = feedback.kind === "idle";
  const triggerRef = useRef<HTMLButtonElement>(null);
  const feedbackRef = useRef<HTMLDivElement>(null);
  const shouldFocusFeedbackRef = useRef(false);
  const shouldReturnFocusToTriggerRef = useRef(false);
  const isPointerOverFeedbackRef = useRef(false);
  const isInteractiveChildFocusedRef = useRef(false);

  const setFeedbackNode = useCallback((node: HTMLDivElement | null) => {
    feedbackRef.current = node;
    if (!node) return;
    return () => {
      if (node.contains(document.activeElement)) {
        shouldReturnFocusToTriggerRef.current = true;
      }
      isPointerOverFeedbackRef.current = false;
      isInteractiveChildFocusedRef.current = false;
      feedbackRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (!isIdle && shouldFocusFeedbackRef.current) {
      const frame = requestAnimationFrame(() => {
        shouldFocusFeedbackRef.current = false;
        feedbackRef.current?.focus();
      });
      return () => cancelAnimationFrame(frame);
    }

    if (isIdle) {
      shouldFocusFeedbackRef.current = false;
      if (shouldReturnFocusToTriggerRef.current) {
        shouldReturnFocusToTriggerRef.current = false;
        triggerRef.current?.focus();
      }
    }
  }, [isIdle]);

  const handleExport = (format: BatchExportFileFormat) => {
    shouldFocusFeedbackRef.current = true;
    onExport(format);
  };

  const handleDismissFeedback = () => {
    shouldReturnFocusToTriggerRef.current = true;
    onDismissFeedback();
  };

  if (feedback.kind !== "idle") {
    return (
      <div
        ref={setFeedbackNode}
        tabIndex={-1}
        role={feedback.kind === "error" ? "alert" : "status"}
        className={feedbackVariants({ intent: feedback.kind })}
        onMouseEnter={() => {
          isPointerOverFeedbackRef.current = true;
          onPauseReset?.();
        }}
        onMouseLeave={() => {
          if (!isPointerOverFeedbackRef.current) return;
          isPointerOverFeedbackRef.current = false;
          if (!isInteractiveChildFocusedRef.current) {
            onResumeReset?.();
          }
        }}
        onFocus={(event) => {
          if (event.target !== event.currentTarget) {
            isInteractiveChildFocusedRef.current = true;
            onPauseReset?.();
          }
        }}
        onBlur={(event) => {
          if (!isInteractiveChildFocusedRef.current) return;
          const nextFocused = event.relatedTarget;
          const staysOnChild =
            nextFocused instanceof Node &&
            nextFocused !== event.currentTarget &&
            event.currentTarget.contains(nextFocused);
          if (!staysOnChild) {
            isInteractiveChildFocusedRef.current = false;
            if (!isPointerOverFeedbackRef.current) {
              onResumeReset?.();
            }
          }
        }}
      >
        {feedback.kind === "pending" ? (
          <>
            <Spinner size="xs" variant="muted" />
            <span className="whitespace-nowrap">Exporting…</span>
          </>
        ) : null}
        {feedback.kind === "queued" ? (
          <>
            <span className={feedbackIconVariants({ intent: "queued" })}>
              <Check size="base" color="inherit" aria-hidden="true" />
            </span>
            <span className="whitespace-nowrap">Export queued</span>
            <InlineButton text="View exports" href={feedback.exportsHref} />
          </>
        ) : null}
        {feedback.kind === "error" ? (
          <>
            <span className={feedbackIconVariants({ intent: "error" })}>
              <CircleAlert size="base" color="inherit" aria-hidden="true" />
            </span>
            <span className="min-w-0 break-words">{feedback.message}</span>
            {feedback.exportsHref ? (
              <InlineButton text="View exports" href={feedback.exportsHref} />
            ) : null}
            <IconButton
              icon={X}
              label="Dismiss"
              size="xs"
              variant="plain"
              onClick={handleDismissFeedback}
            />
          </>
        ) : null}
      </div>
    );
  }

  // The formats wait for the row limits while they load. If they fail to load,
  // exports go out without one and the worker's BATCH_EXPORT_ROW_LIMIT applies.
  const getItems = (): DropdownMenuItemDefinition[] => {
    if (disabledReason) return [];
    if (isRowLimitsPending) {
      return [{ type: "loading", id: "row-limits-loading" }];
    }
    const rowLimitItems: DropdownMenuItemDefinition[] =
      rowLimitOptions && selectedRowLimit !== undefined
        ? [
            {
              type: "submenu",
              id: "row-limit",
              title: `Row limit: ${selectedRowLimit.toLocaleString("en-US")}`,
              items: rowLimitOptions.map((option) => ({
                type: "radio",
                id: `row-limit-${option}`,
                title: `${option.toLocaleString("en-US")} rows`,
                checked: option === selectedRowLimit,
                onSelect: () => onSelectRowLimit(option),
              })),
            },
            { type: "separator", id: "row-limit-separator" },
          ]
        : [];
    return [
      ...rowLimitItems,
      ...Object.entries(exportOptions).map(
        ([key, options]): DropdownMenuItemDefinition => ({
          type: "item",
          id: key,
          title: `As ${options.label}`,
          onClick: () => handleExport(key as BatchExportFileFormat),
        }),
      ),
    ];
  };

  return (
    <DropdownMenu
      title="Export"
      description={disabledReason ? undefined : warningMessage}
      emptyText={disabledReason}
      width="wide"
      items={getItems()}
    >
      {({ getTriggerProps }) => (
        <IconButton
          {...getTriggerProps({ ref: triggerRef })}
          icon={Download}
          label="Export"
          title="Export"
          variant="ghost"
          size="md"
        />
      )}
    </DropdownMenu>
  );
}
