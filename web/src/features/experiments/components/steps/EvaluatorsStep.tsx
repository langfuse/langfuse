/* eslint-disable @typescript-eslint/no-deprecated -- Legacy UI usage retained during migration to design-system components. */
import React from "react";
import { FormItem, FormLabel, FormMessage } from "@/src/components/ui/form";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/src/components/ui/dialog";
import { TemplateSelector } from "@/src/features/evals/components/TemplateSelector";
import {
  EvaluatorForm,
  useEvaluatorFormTemplate,
} from "@/src/features/evals/components/EvaluatorForm";
import { type EvaluatorsStepProps } from "@/src/features/experiments/types/stepProps";
import { StepHeader } from "@/src/features/experiments/components/shared/StepHeader";
import { ExperimentEvaluatorAssignments } from "@/src/features/experiments/components/ExperimentEvaluatorAssignments/ExperimentEvaluatorAssignments";

function EvaluatorSelectorContent({
  projectId,
  datasetId,
  datasetVersion,
  evaluatorAssignmentsRef,
  evaluatorState,
  hasEvalReadAccess,
  hasEvalWriteAccess,
}: {
  projectId: string;
  datasetId: string | null;
  datasetVersion: string | undefined;
  evaluatorAssignmentsRef: EvaluatorsStepProps["evaluatorAssignmentsRef"];
  evaluatorState: EvaluatorsStepProps["evaluatorState"];
  hasEvalReadAccess: boolean;
  hasEvalWriteAccess: boolean;
}) {
  if (!hasEvalReadAccess || !datasetId) {
    return (
      <p className="text-muted-foreground text-sm">
        {!hasEvalReadAccess
          ? "You don't have permission to manage evaluators"
          : "Please select a dataset first to configure evaluators"}
      </p>
    );
  }

  if (evaluatorState.version === "v2") {
    if (evaluatorState.isLoadingAssignments) {
      return <div className="bg-skeleton h-20 w-full rounded-md" />;
    }

    return (
      <ExperimentEvaluatorAssignments
        ref={evaluatorAssignmentsRef}
        showSaveButton={false}
        projectId={projectId}
        datasetId={datasetId}
        datasetVersion={datasetVersion}
        evaluatorOptions={evaluatorState.evaluatorOptions}
        initialAssignments={evaluatorState.selectedAssignments}
        search={evaluatorState.search}
        onSearchChange={evaluatorState.onSearchChange}
        onSaveAssignments={evaluatorState.onSaveAssignments}
        disabled={!hasEvalWriteAccess || evaluatorState.isUpdating}
      />
    );
  }

  return (
    <TemplateSelector
      projectId={projectId}
      datasetId={datasetId!}
      evalTemplates={evaluatorState.evalTemplates}
      onConfigureTemplate={evaluatorState.handleConfigureEvaluator}
      onSelectEvaluator={evaluatorState.handleSelectEvaluator}
      disabled={!hasEvalWriteAccess}
    />
  );
}

export const EvaluatorsStep: React.FC<EvaluatorsStepProps> = ({
  projectId,
  datasetId,
  datasetVersion,
  evaluatorAssignmentsRef,
  evaluatorState,
  permissions,
}) => {
  const { hasEvalReadAccess, hasEvalWriteAccess } = permissions;
  const legacyEvaluatorState =
    evaluatorState.version === "legacy" ? evaluatorState : undefined;
  const evalTemplate = useEvaluatorFormTemplate({
    evalTemplates: legacyEvaluatorState?.evalTemplates ?? [],
    evalTemplate:
      legacyEvaluatorState?.selectedEvaluatorData?.evaluator.evalTemplate,
    templateId: legacyEvaluatorState?.selectedEvaluatorData?.templateId,
  });
  return (
    <div className="space-y-6">
      <StepHeader
        title="Evaluators (Optional)"
        description={
          evaluatorState.version === "v2"
            ? "Choose evaluators to score experiment results and review their variable mappings."
            : "Configure evaluators to automatically score experiment results. You can add multiple evaluators to assess different aspects of your LLM outputs."
        }
      />

      <FormItem className="space-y-3">
        {evaluatorState.version === "legacy" ? (
          <FormLabel>Evaluators</FormLabel>
        ) : null}
        <EvaluatorSelectorContent
          projectId={projectId}
          datasetId={datasetId}
          datasetVersion={datasetVersion}
          evaluatorAssignmentsRef={evaluatorAssignmentsRef}
          evaluatorState={evaluatorState}
          hasEvalReadAccess={hasEvalReadAccess}
          hasEvalWriteAccess={hasEvalWriteAccess}
        />
        <FormMessage />
      </FormItem>

      {/* Dialog for configuring evaluators */}
      {evaluatorState.version === "legacy" &&
        evaluatorState.selectedEvaluatorData &&
        evalTemplate && (
          <Dialog
            open={evaluatorState.showEvaluatorForm}
            onOpenChange={(open) => {
              if (!open) {
                evaluatorState.handleCloseEvaluatorForm();
              }
            }}
          >
            <DialogContent className="max-h-[90vh] max-w-(--breakpoint-md) overflow-y-auto">
              <DialogHeader>
                <DialogTitle>
                  {evaluatorState.selectedEvaluatorData.evaluator.id
                    ? "Edit"
                    : "Configure"}{" "}
                  Evaluator
                </DialogTitle>
              </DialogHeader>
              <EvaluatorForm
                useDialog={true}
                projectId={projectId}
                evalTemplate={evalTemplate}
                existingEvaluator={
                  evaluatorState.selectedEvaluatorData.evaluator
                }
                mode={
                  evaluatorState.selectedEvaluatorData.evaluator.id
                    ? "edit"
                    : "create"
                }
                hideTargetSection={
                  !evaluatorState.selectedEvaluatorData.evaluator.id
                }
                onFormSuccess={evaluatorState.handleEvaluatorSuccess}
                preprocessFormValues={evaluatorState.preprocessFormValues}
              />
            </DialogContent>
          </Dialog>
        )}
    </div>
  );
};
