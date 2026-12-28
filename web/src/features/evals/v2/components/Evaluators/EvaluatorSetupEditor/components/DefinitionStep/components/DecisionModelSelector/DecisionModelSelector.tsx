import { useState } from "react";
import {
  DECISION_MODEL_CONNECTIONS_HINT,
  isAllowedDecisionModel,
  isTextAdapterDecisionModel,
  unsupportedDecisionModelMessage,
} from "@langfuse/shared";

import { Button } from "@/src/components/ui/button";
import { PopoverTrigger } from "@/src/components/ui/popover";
import {
  JudgeModelPicker,
  JudgeModelPickerTrigger,
} from "@/src/features/evals/v2/components/Evaluators/JudgeModelPicker/JudgeModelPicker";
import { decisionModelsByProvider } from "@/src/features/evals/v2/fns/evaluators/decisionModelsByProvider";
import { preferredDecisionModel } from "@/src/features/evals/v2/fns/evaluators/preferredDecisionModel";
import { useEvaluatorSetupStore } from "@/src/features/evals/v2/store/evaluatorSetupStore/EvaluatorSetupStoreProvider";
import { api } from "@/src/utils/api";

/**
 * Same content-width model menu as an LLM-as-a-judge, limited to decision
 * models. No project default and no sampling parameters.
 */
export function DecisionModelSelector({
  projectId,
  onConfigureProviders,
}: {
  projectId: string;
  onConfigureProviders: () => void;
}) {
  const [open, setOpen] = useState(false);
  const selectedModel = useEvaluatorSetupStore((state) => state.selectedModel);
  const selectModel = useEvaluatorSetupStore(
    (state) => state.actions.selectModel,
  );
  const connections = api.llmApiKey.effective.useQuery({
    projectId,
    includeDecisionModels: true,
  });

  const rows = connections.data?.data ?? [];
  const modelsByProvider = decisionModelsByProvider(rows);

  const selectedConnection = rows.find(
    (connection) => connection.provider === selectedModel?.provider,
  );
  // A saved TypeSafe version can outlive the connection's current list. An
  // OpenAI or Google model outside the decision-model list must not be offered again.
  const selectedIsAllowed =
    selectedModel != null &&
    (selectedConnection == null ||
      isAllowedDecisionModel(selectedConnection.adapter, selectedModel.model));
  if (selectedModel && selectedIsAllowed) {
    const listed = modelsByProvider.get(selectedModel.provider) ?? [];
    if (!listed.includes(selectedModel.model)) {
      modelsByProvider.set(selectedModel.provider, [
        ...listed,
        selectedModel.model,
      ]);
    }
  }

  const providerGroups = Array.from(modelsByProvider.entries()).sort(
    (left, right) =>
      Number(right[1].some(isTextAdapterDecisionModel)) -
      Number(left[1].some(isTextAdapterDecisionModel)),
  );
  const unsupportedMessage =
    selectedModel != null && selectedConnection != null && !selectedIsAllowed
      ? (unsupportedDecisionModelMessage(
          selectedConnection.adapter,
          selectedModel.model,
        ) ??
        `Connection "${selectedConnection.provider}" is not a decision-model connection. Use ${DECISION_MODEL_CONNECTIONS_HINT}.`)
      : null;
  // Shown until the user picks a model. The store stays untouched.
  const displayedModel = selectedModel ?? preferredDecisionModel(rows);

  if (
    connections.isSuccess &&
    providerGroups.length === 0 &&
    selectedModel == null
  ) {
    const label = "Add an OpenAI, Google AI Studio or TypeSafe connection";
    return (
      <Button
        type="button"
        variant="outline"
        className="max-w-full min-w-0"
        onClick={onConfigureProviders}
      >
        <span className="truncate" title={label}>
          {label}
        </span>
      </Button>
    );
  }

  return (
    <div className="flex w-fit max-w-full flex-col items-start gap-1.5">
      <JudgeModelPicker
        purpose="decision"
        open={open}
        onOpenChange={setOpen}
        providerGroups={providerGroups}
        selectedModel={displayedModel}
        onSelect={selectModel}
        onConfigureProviders={onConfigureProviders}
      >
        <PopoverTrigger asChild>
          <JudgeModelPickerTrigger
            mode="custom"
            selectedModel={displayedModel}
            disabled={false}
          />
        </PopoverTrigger>
      </JudgeModelPicker>
      {unsupportedMessage ? (
        <p className="text-destructive text-xs">{unsupportedMessage}</p>
      ) : null}
    </div>
  );
}
