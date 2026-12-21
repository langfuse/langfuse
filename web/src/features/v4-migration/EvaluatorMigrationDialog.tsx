/* eslint-disable no-nested-ternary, @typescript-eslint/no-deprecated -- Legacy UI usage retained during migration to design-system components. */
import { BotMessageSquare, Wrench } from "@langfuse/icons";
import { useState } from "react";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/src/components/ui/dialog";
import { Button } from "@/src/components/ui/button";
import {
  useIsInAppAgentLauncherVisible,
  useInAppAiAgent,
} from "@/src/features/in-app-agent/components/InAppAiAgentProvider";
import { usePostHogClientCapture } from "@/src/features/posthog-analytics/usePostHogClientCapture";
import { useQueryProjectOrOrganization } from "@/src/features/projects/hooks";

type EvaluatorMigrationScope = { type: "all" } | { type: "single" };

type EvaluatorMigrationDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  scope: EvaluatorMigrationScope;
  assistantPrompt: string;
  onManualUpgrade: () => void;
  onAssistantStarted: () => void;
  /** Opens the dialog with this action already selected, skipping the
   *  choice screen. Only honored while AI features are enabled. */
  initialAction?: SelectedMigrationAction;
};

type SelectedMigrationAction = "assistant";

export function EvaluatorMigrationDialog({
  open,
  onOpenChange,
  scope,
  assistantPrompt,
  onManualUpgrade,
  onAssistantStarted,
  initialAction,
}: EvaluatorMigrationDialogProps) {
  const isInAppAgentLauncherVisible = useIsInAppAgentLauncherVisible();
  const { organization } = useQueryProjectOrOrganization();
  const { openAssistant, submit } = useInAppAiAgent();
  const [selectedAction, setSelectedAction] =
    useState<SelectedMigrationAction | null>(null);

  const aiFeaturesEnabled = Boolean(organization?.aiFeaturesEnabled);
  const isSingleEvaluator = scope.type === "single";
  const showAssistantOption = isInAppAgentLauncherVisible;
  // With AI features disabled the dialog stays on the choice screen; a
  // selection made there applies once they are enabled.
  const effectiveAction = aiFeaturesEnabled
    ? (selectedAction ??
      (initialAction === "assistant" && showAssistantOption
        ? "assistant"
        : null))
    : null;

  const capture = usePostHogClientCapture();
  const startAssistant = async () => {
    const opened = openAssistant("v4_migration");
    if (!opened) return;

    onAssistantStarted();
    onOpenChange(false);
    await submit(assistantPrompt, { newConversation: true });
  };

  const handleAssistantClick = () => {
    setSelectedAction("assistant");
    if (!aiFeaturesEnabled) {
      openAssistant("v4_migration");
    }
  };

  const handleManualClick = () => {
    // The assistant branch is covered by in_app_agent:new_chat_started
    // (entryPoint "v4_migration"); this event completes the funnel fork.
    capture("v4_migration:evals_manual_upgrade_clicked", {
      scope: isSingleEvaluator ? "single" : "bulk",
    });
    // The parent closes the dialog itself, which skips the reset in
    // `onOpenChange`.
    setSelectedAction(null);
    onManualUpgrade();
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) setSelectedAction(null);
        onOpenChange(nextOpen);
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {effectiveAction === "assistant"
              ? "Ready to start your evaluator upgrade?"
              : isSingleEvaluator
                ? "How would you like to upgrade this evaluator?"
                : "How would you like to upgrade your evaluators?"}
          </DialogTitle>
        </DialogHeader>
        <DialogBody className="gap-3">
          {effectiveAction === "assistant" ? (
            <p className="text-muted-foreground text-sm">
              Halo will review your deprecated evaluators and suggest upgrading
              all of them at once.
            </p>
          ) : (
            <>
              {showAssistantOption ? (
                <Button
                  type="button"
                  variant="outline"
                  className="h-auto justify-start gap-3 p-4 text-left"
                  onClick={handleAssistantClick}
                >
                  <BotMessageSquare size="base" color="default" />
                  <span className="flex flex-col gap-1">
                    <span className="font-bold">Use Halo</span>
                    <span className="text-muted-foreground text-sm font-normal">
                      Suggest upgrading all deprecated evaluators at once.
                    </span>
                  </span>
                </Button>
              ) : null}
              <Button
                type="button"
                variant="outline"
                className="h-auto justify-start gap-3 p-4 text-left"
                onClick={handleManualClick}
              >
                <Wrench size="base" color="default" />
                <span className="flex flex-col gap-1">
                  <span className="font-bold">
                    {isSingleEvaluator
                      ? "Upgrade just this evaluator"
                      : "Upgrade manually"}
                  </span>
                  <span className="text-muted-foreground text-sm font-normal">
                    {isSingleEvaluator ? (
                      "Open the evaluator upgrade form."
                    ) : (
                      <>
                        Click the Upgrade now button on an evaluator to <br />
                        review it and start each upgrade individually.
                      </>
                    )}
                  </span>
                </span>
              </Button>
            </>
          )}
        </DialogBody>
        {effectiveAction ? (
          <DialogFooter>
            {/* Back returns to the choice screen; when the dialog opened
                  preselected there is no choice screen to go back to. */}
            {selectedAction ? (
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setSelectedAction(null);
                }}
              >
                Back
              </Button>
            ) : null}
            <Button type="button" onClick={startAssistant}>
              Start upgrade now
            </Button>
          </DialogFooter>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
