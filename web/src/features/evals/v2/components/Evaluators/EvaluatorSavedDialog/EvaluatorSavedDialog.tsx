/* eslint-disable @typescript-eslint/no-deprecated -- Legacy UI usage retained during migration to design-system components. */
import type { ReactNode } from "react";
import { EvalTargetObject } from "@langfuse/shared";
import { Button } from "@/src/components/ui/button";
import {
  Collapsible,
  CollapsibleContent,
} from "@/src/components/ui/collapsible";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/src/components/ui/dialog";
import { RadioGroup } from "@/src/components/design-system/RadioGroup/RadioGroup";
import { Tooltip } from "@/src/components/design-system/Tooltip/Tooltip";
import type { EvaluatorTargetObject } from "@/src/features/evals/v2/store/evaluatorSetupStore/evaluatorSetupStore";
import { cn } from "@/src/utils/tailwind";
import styles from "./EvaluatorSavedDialog.module.css";

export type EvaluatorSavedMode = "test-filters" | "different-scope";

const modeOptions = [
  {
    value: "test-filters",
    title: "Reuse the configured filters",
    description:
      "Reuses a matching rule or creates a new rule from these filters.",
  },
  {
    value: "different-scope",
    title: "Run on a different scope",
    description: "Attach to a rule you already have, or create a new one.",
  },
] as const;

const scoredUnitByTarget = {
  [EvalTargetObject.EVENT]: "observations",
  [EvalTargetObject.TRACE_TRANSCRIPT]: "traces",
  [EvalTargetObject.SESSION_TRANSCRIPT]: "sessions",
} satisfies Record<EvaluatorTargetObject, string>;

export function EvaluatorSavedDialog({
  open,
  mode,
  modeContentByMode,
  backfillContent,
  warning,
  costSummary,
  targetObject,
  canSubmit,
  isSubmitting,
  primaryActionLabel,
  onModeChange,
  onDismiss,
  onSecondaryAction,
  onPrimaryAction,
  onOpenAutoFocus,
  onCloseAnimationEnd,
}: {
  open: boolean;
  mode: EvaluatorSavedMode;
  modeContentByMode: Record<EvaluatorSavedMode, ReactNode>;
  backfillContent?: ReactNode;
  warning?: ReactNode;
  costSummary: ReactNode;
  targetObject?: EvaluatorTargetObject;
  canSubmit: boolean;
  isSubmitting: boolean;
  primaryActionLabel: string;
  onModeChange: (mode: EvaluatorSavedMode) => void;
  onDismiss: () => void;
  onSecondaryAction: () => void;
  onPrimaryAction: () => void;
  onOpenAutoFocus?: () => void;
  onCloseAnimationEnd?: () => void;
}) {
  const unit = scoredUnitByTarget[targetObject ?? EvalTargetObject.EVENT];
  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) onDismiss();
      }}
    >
      <DialogContent
        className="ph-no-capture sm:max-w-4xl"
        closeOnInteractionOutside
        onOpenAutoFocus={onOpenAutoFocus}
        onCloseAutoFocus={onCloseAnimationEnd}
      >
        <DialogHeader className="[&>div]:items-start [&>div>button]:-mt-1">
          <DialogTitle>Evaluator saved</DialogTitle>
          <DialogDescription>
            Choose which {unit} this evaluator should score.
          </DialogDescription>
        </DialogHeader>
        <DialogBody className="gap-0 p-0">
          <div className="grid h-[30rem] grid-cols-[minmax(0,1fr)_15rem] overflow-hidden">
            <div className="min-w-0 overflow-y-auto px-6 py-5">
              {warning ? <div className="mb-4">{warning}</div> : null}
              <h3 className="mb-2 text-sm font-bold">
                Set up rule to run on incoming {unit}
              </h3>
              <RadioGroup
                value={mode}
                onValueChange={(value) =>
                  onModeChange(value as EvaluatorSavedMode)
                }
              >
                {modeOptions.map((option) => {
                  const selected = option.value === mode;
                  const id = `evaluator-saved-mode-${option.value}`;
                  const contentId = `${id}-content`;

                  return (
                    <Collapsible key={option.value} open={selected} asChild>
                      <div
                        className={cn(
                          "min-w-0 rounded-md border p-3 transition-colors duration-200",
                          selected
                            ? "border-foreground bg-background"
                            : "bg-muted/30 hover:bg-muted/50 cursor-pointer",
                        )}
                        onClick={(event) => {
                          if (selected) return;
                          const target = event.target as HTMLElement;
                          if (
                            target.closest(
                              "button, input, label, a, [role='radio']",
                            )
                          ) {
                            return;
                          }
                          onModeChange(option.value);
                        }}
                      >
                        <div className="flex items-start gap-2">
                          <div className="mt-0.5">
                            <RadioGroup.Item
                              id={id}
                              value={option.value}
                              aria-controls={contentId}
                            />
                          </div>
                          <div className="min-w-0 flex-1">
                            <label
                              htmlFor={id}
                              className="block cursor-pointer text-sm leading-none font-bold"
                            >
                              {option.title}
                            </label>
                            <p className="text-muted-foreground mt-1.5 text-xs">
                              {option.description}
                            </p>
                          </div>
                        </div>
                        <CollapsibleContent
                          id={contentId}
                          aria-labelledby={id}
                          className={cn(styles.collapsibleContent, "space-y-3")}
                        >
                          <div className="mt-3 ml-6 min-w-0 pr-1">
                            {modeContentByMode[option.value]}
                          </div>
                          {backfillContent}
                        </CollapsibleContent>
                      </div>
                    </Collapsible>
                  );
                })}
              </RadioGroup>
            </div>
            <aside
              className={cn(
                "overflow-y-auto px-5 py-5",
                costSummary && "border-l",
              )}
            >
              {costSummary}
            </aside>
          </div>
        </DialogBody>
        <DialogFooter className="px-6 py-3">
          <Tooltip
            label={`It remains available for batch evaluations and prompt experiments. Set up incoming ${unit} later.`}
          >
            {({ getTriggerProps }) => (
              <Button
                {...getTriggerProps()}
                variant="outline"
                disabled={isSubmitting}
                onClick={onSecondaryAction}
              >
                Save for later
              </Button>
            )}
          </Tooltip>
          <Button
            disabled={!canSubmit}
            loading={isSubmitting}
            loadingText="Starting evaluator..."
            onClick={onPrimaryAction}
          >
            {primaryActionLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
