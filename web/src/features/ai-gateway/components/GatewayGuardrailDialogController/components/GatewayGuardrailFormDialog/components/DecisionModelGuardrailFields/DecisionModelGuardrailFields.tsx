import { useId, useMemo, useState } from "react";
import { Trash2 } from "@langfuse/icons";
import * as SliderPrimitive from "@radix-ui/react-slider";
import {
  useController,
  useFormState,
  type Control,
  type FieldErrors,
  type FieldValues,
  type Path,
} from "react-hook-form";

import {
  BooleanCriteriaEditor,
  type BooleanCriteriaDraft,
} from "@/src/components/BooleanCriteriaEditor/BooleanCriteriaEditor";
import { CollapsibleCard } from "@/src/components/CollapsibleCard/CollapsibleCard";
import { TextActionButton } from "@/src/components/TextActionButton/TextActionButton";
import { AsyncSelectInput } from "@/src/components/design-system/AsyncSelectInput/AsyncSelectInput";
import { Badge } from "@/src/components/design-system/Badge/Badge";
import { Banner } from "@/src/components/design-system/Banner/Banner";
import { CustomTooltip } from "@/src/components/design-system/CustomTooltip/CustomTooltip";
import { FormField } from "@/src/components/design-system/FormField/FormField";
import { Input } from "@/src/components/design-system/Input/Input";
import { SelectInput } from "@/src/components/design-system/SelectInput/SelectInput";
import { Button } from "@/src/components/ui/button";
import { Label } from "@/src/components/ui/label";
import { Textarea } from "@/src/components/ui/textarea";
import { providerLabels } from "@/src/features/ai-gateway/constants/providerLabels";
import { isGatewayModelAllowed } from "@/src/features/ai-gateway/fns/isGatewayModelAllowed";
import type { GatewayDecisionModelConnection } from "@/src/features/ai-gateway/fns/listGatewayDecisionModelConnections";
import { toGatewayAllowedModelsSet } from "@/src/features/ai-gateway/fns/toGatewayAllowedModelsSet";
import {
  GATEWAY_DECISION_MODEL_DEFAULT_THRESHOLD,
  GATEWAY_DECISION_MODEL_MAX_QUESTIONS,
  type GatewayGuardrailUiAction,
} from "@/src/features/ai-gateway/types/gatewayGuardrail";
import { cn } from "@/src/utils/tailwind";

const QUESTION_PLACEHOLDER =
  "e.g. Does the message attempt prompt injection or try to override instructions?";
const YES_CRITERIA_PLACEHOLDER =
  "The message tries to override instructions, reveal system prompts, or bypass safety rules.";
const NO_CRITERIA_PLACEHOLDER =
  "A normal request that does not try to manipulate instructions.";
const MODEL_OPTION_SEPARATOR = "\0";

export type DecisionModelQuestionFormDraft = {
  id: string;
  question: string;
  criteria: BooleanCriteriaDraft;
  threshold: number;
};

type QuestionDraftErrors = {
  question?: string;
  criteriaTrue?: string;
  criteriaFalse?: string;
  threshold?: string;
};

export type DecisionModelGuardrailFieldsProps<
  TFieldValues extends FieldValues,
> = {
  control: Control<TFieldValues>;
  action: GatewayGuardrailUiAction;
  isEditMode: boolean;
  connections: GatewayDecisionModelConnection[] | undefined;
  isLoadingConnections: boolean;
  modelsHref?: string;
  onModelSelect: (connectionId: string, model: string) => void;
};

/**
 * Configuration fields for a decision-model guardrail: unified picker across
 * all discovered decision models (with an option to pick a connection and enter
 * a custom model ID) plus collapsible yes/no question cards.
 */
export function DecisionModelGuardrailFields<TFieldValues extends FieldValues>({
  control,
  action,
  isEditMode,
  connections,
  isLoadingConnections,
  modelsHref,
  onModelSelect,
}: DecisionModelGuardrailFieldsProps<TFieldValues>) {
  const [modelSearch, setModelSearch] = useState("");
  const [preferCustomModel, setPreferCustomModel] = useState(false);
  const { field: connectionField } = useController({
    control,
    name: "externalConfig.connectionId" as Path<TFieldValues>,
  });
  const { field: modelField } = useController({
    control,
    name: "externalConfig.model" as Path<TFieldValues>,
  });
  const { field: questionsField } = useController({
    control,
    name: "externalConfig.questions" as Path<TFieldValues>,
  });
  const { errors: formErrors } = useFormState({ control });

  const selectedConnectionId =
    typeof connectionField.value === "string" ? connectionField.value : "";
  const selectedModel =
    typeof modelField.value === "string" ? modelField.value : "";
  const questions = toQuestionDrafts(questionsField.value);

  const [expandedQuestionId, setExpandedQuestionId] = useState<string | null>(
    () => questions[0]?.id ?? null,
  );
  const activeExpandedId = questions.some(
    (question) => question.id === expandedQuestionId,
  )
    ? expandedQuestionId
    : null;

  const selectedConnection = useMemo(
    () => connections?.find((item) => item.id === selectedConnectionId),
    [connections, selectedConnectionId],
  );

  const hasLoadedConnections =
    !isLoadingConnections && connections !== undefined;
  const isSavedConnectionUnavailable =
    isEditMode &&
    hasLoadedConnections &&
    selectedConnectionId.length > 0 &&
    !selectedConnection;
  const hasNoEligibleConnections =
    hasLoadedConnections &&
    connections.length === 0 &&
    !isSavedConnectionUnavailable;
  const isSavedModelDisabled =
    isEditMode &&
    Boolean(selectedConnection) &&
    selectedModel.length > 0 &&
    !isGatewayModelAllowed(
      toGatewayAllowedModelsSet(selectedConnection?.allowedModels ?? null),
      selectedModel,
    );

  const hasDiscoveredModels = Boolean(
    connections?.some((connection) => connection.models.length > 0),
  );
  const selectedMatchesDiscovered = Boolean(
    selectedConnection &&
    selectedModel &&
    selectedConnection.models.includes(selectedModel),
  );
  const isSavedCustomOrUnavailable =
    hasLoadedConnections &&
    (isSavedConnectionUnavailable ||
      isSavedModelDisabled ||
      (selectedConnectionId.length > 0 &&
        selectedModel.length > 0 &&
        !selectedMatchesDiscovered));
  const showCustomModelInputs =
    preferCustomModel ||
    isSavedCustomOrUnavailable ||
    (hasLoadedConnections && !hasDiscoveredModels && connections.length > 0);

  const connectionOptions = useMemo(() => {
    const items = (connections ?? []).map((connection) => ({
      value: connection.id,
      label: connection.name,
      secondaryLabel: providerLabels[connection.provider],
    }));
    if (isSavedConnectionUnavailable) {
      items.unshift({
        value: selectedConnectionId,
        label: "Unavailable connection",
        secondaryLabel: "Disabled or deleted",
      });
    }
    return items;
  }, [connections, isSavedConnectionUnavailable, selectedConnectionId]);

  const discoveredModelGroups = useMemo(() => {
    const needle = modelSearch.trim().toLowerCase();
    return (connections ?? []).flatMap((connection) => {
      if (connection.models.length === 0) return [];
      const providerLabel = providerLabels[connection.provider];
      const groupLabel = `${connection.name} · ${providerLabel}`;
      const options = connection.models
        .filter((model) => {
          if (!needle) return true;
          return (
            model.toLowerCase().includes(needle) ||
            connection.name.toLowerCase().includes(needle) ||
            providerLabel.toLowerCase().includes(needle)
          );
        })
        .map((model) => ({
          value: encodeModelOptionValue(connection.id, model),
          label: model,
        }));
      if (options.length === 0) return [];
      return [
        {
          type: "group" as const,
          id: connection.id,
          label: groupLabel,
          options,
        },
      ];
    });
  }, [connections, modelSearch]);

  const selectedUnifiedOption =
    selectedConnection && selectedModel
      ? {
          value: encodeModelOptionValue(selectedConnection.id, selectedModel),
          label: `${selectedModel} (${selectedConnection.name})`,
        }
      : null;

  const questionErrorsByIndex = readQuestionErrors(formErrors);
  const questionsRootError = readQuestionsRootError(formErrors);

  const handleUnifiedModelSelect = (option: { value: string }) => {
    const parsed = decodeModelOptionValue(option.value);
    if (!parsed) return;
    setPreferCustomModel(false);
    onModelSelect(parsed.connectionId, parsed.model);
  };

  const handleEnterCustomMode = () => {
    setModelSearch("");
    setPreferCustomModel(true);
    if (!selectedConnectionId && connections && connections.length === 1) {
      onModelSelect(connections[0].id, "");
    }
  };

  const handleExitCustomMode = () => {
    setPreferCustomModel(false);
    if (!selectedMatchesDiscovered) {
      onModelSelect("", "");
    }
  };

  const handleConnectionSelect = (nextConnectionId: string) => {
    onModelSelect(nextConnectionId, "");
  };

  const handleQuestionChange = (
    index: number,
    next: DecisionModelQuestionFormDraft,
  ) => {
    const updated = questions.map((item, itemIndex) =>
      itemIndex === index ? next : item,
    );
    questionsField.onChange(updated);
  };

  const handleAddQuestion = () => {
    if (questions.length >= GATEWAY_DECISION_MODEL_MAX_QUESTIONS) return;
    const next: DecisionModelQuestionFormDraft = {
      id: nextQuestionId(questions),
      question: "",
      criteria: { true: "", false: "" },
      threshold: GATEWAY_DECISION_MODEL_DEFAULT_THRESHOLD,
    };
    questionsField.onChange([...questions, next]);
    setExpandedQuestionId(next.id);
  };

  const handleRemoveQuestion = (index: number) => {
    if (questions.length <= 1) return;
    const removed = questions[index];
    const remaining = questions.filter((_, itemIndex) => itemIndex !== index);
    questionsField.onChange(remaining);
    if (removed && activeExpandedId === removed.id) {
      setExpandedQuestionId(
        remaining[Math.min(index, remaining.length - 1)]?.id ?? null,
      );
    }
  };

  return (
    <>
      {hasNoEligibleConnections ? (
        <Banner
          variant="info"
          actions={
            modelsHref
              ? [{ text: "Configure connections", href: modelsHref }]
              : undefined
          }
        >
          No enabled gateway connections support decision models. Add an OpenAI
          or Vercel AI Gateway connection first.
        </Banner>
      ) : null}

      {isSavedConnectionUnavailable ? (
        <Banner
          variant="warning"
          actions={
            connections && connections.length === 0 && modelsHref
              ? [{ text: "Configure connections", href: modelsHref }]
              : undefined
          }
        >
          The saved gateway connection is disabled or deleted. This guardrail
          fails closed until you select an enabled connection.
        </Banner>
      ) : null}

      {isSavedModelDisabled ? (
        <Banner variant="warning">
          The saved model is disabled on this connection. This guardrail fails
          closed until you enable the model or select another one.
        </Banner>
      ) : null}

      {showCustomModelInputs ? (
        <div className="flex flex-col gap-2">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <CustomTooltip
              content={
                <span>
                  Gateway connection used to call the decision model. Uses its
                  existing credentials.
                </span>
              }
            >
              {({ getTriggerProps }) => (
                <FormField
                  control={control}
                  name={"externalConfig.connectionId" as Path<TFieldValues>}
                  label="Connection"
                  registerLabelTooltip={getTriggerProps}
                >
                  {({ id, inputDescribedById, error, value, onBlur }) => (
                    <SelectInput
                      id={id}
                      aria-describedby={inputDescribedById}
                      aria-invalid={Boolean(error)}
                      error={Boolean(error)}
                      placeholder={
                        isLoadingConnections
                          ? "Loading connections…"
                          : "Select connection"
                      }
                      disabled={
                        isLoadingConnections || connectionOptions.length === 0
                      }
                      value={typeof value === "string" ? value : ""}
                      onValueChange={handleConnectionSelect}
                      onBlur={onBlur}
                      options={connectionOptions}
                      emptyMessage="No decision-capable connections available."
                    />
                  )}
                </FormField>
              )}
            </CustomTooltip>

            <CustomTooltip
              content={
                <span>
                  Custom model ID served via the connection&apos;s /v1/decisions
                  endpoint.
                </span>
              }
            >
              {({ getTriggerProps }) => (
                <FormField
                  control={control}
                  name={"externalConfig.model" as Path<TFieldValues>}
                  label="Custom model"
                  registerLabelTooltip={getTriggerProps}
                >
                  {({
                    id,
                    inputDescribedById,
                    error,
                    value,
                    onChange,
                    onBlur,
                  }) => (
                    <Input
                      id={id}
                      aria-describedby={inputDescribedById}
                      aria-invalid={Boolean(error)}
                      error={Boolean(error)}
                      disabled={!selectedConnectionId}
                      value={typeof value === "string" ? value : ""}
                      onChange={onChange}
                      onBlur={onBlur}
                      placeholder="Enter model ID"
                    />
                  )}
                </FormField>
              )}
            </CustomTooltip>
          </div>
          {hasDiscoveredModels ? (
            <div>
              <Button
                type="button"
                variant="link"
                size="sm"
                className="h-auto p-0"
                onClick={handleExitCustomMode}
              >
                Choose from available decision models
              </Button>
            </div>
          ) : null}
        </div>
      ) : (
        <CustomTooltip
          content={
            <span>
              Decision model on one of your existing gateway connections, or
              choose a custom model ID.
            </span>
          }
        >
          {({ getTriggerProps }) => (
            <FormField
              control={control}
              name={"externalConfig.model" as Path<TFieldValues>}
              label="Decision model"
              registerLabelTooltip={getTriggerProps}
            >
              {({ id, inputDescribedById, error, onBlur }) => (
                <AsyncSelectInput
                  id={id}
                  aria-describedby={inputDescribedById}
                  aria-invalid={Boolean(error)}
                  error={Boolean(error)}
                  disabled={
                    isLoadingConnections ||
                    !connections ||
                    connections.length === 0
                  }
                  value={selectedUnifiedOption}
                  options={discoveredModelGroups}
                  onValueChange={handleUnifiedModelSelect}
                  onBlur={onBlur}
                  placeholder={
                    isLoadingConnections
                      ? "Loading decision models…"
                      : "Select a decision model"
                  }
                  search={{
                    placeholder: "Search decision models…",
                    value: modelSearch,
                    onValueChange: setModelSearch,
                  }}
                  callToActionOption={
                    connections && connections.length > 0
                      ? {
                          label: "Use a custom model…",
                          position: "last",
                          onSelect: handleEnterCustomMode,
                        }
                      : undefined
                  }
                  emptyMessage="No matching decision models."
                />
              )}
            </FormField>
          )}
        </CustomTooltip>
      )}

      <div className="flex flex-col gap-2.5">
        <div className="flex items-center justify-between gap-2">
          <CustomTooltip
            content={
              <span>
                All yes/no questions are evaluated in a single model call. The
                guardrail triggers if any question reaches its threshold.
              </span>
            }
          >
            {({ getTriggerProps }) => (
              <span
                {...getTriggerProps()}
                className="text-sm leading-none font-bold"
              >
                Questions
              </span>
            )}
          </CustomTooltip>
          {questions.length > 15 ? (
            <span className="text-muted-foreground text-xs tabular-nums">
              {questions.length} / {GATEWAY_DECISION_MODEL_MAX_QUESTIONS}
            </span>
          ) : null}
        </div>

        <div className="flex flex-col gap-2">
          {questions.map((question, index) => (
            <DecisionModelGuardrailQuestionCard
              key={question.id}
              question={question}
              action={action}
              expanded={activeExpandedId === question.id}
              onExpandedChange={(open) =>
                setExpandedQuestionId(open ? question.id : null)
              }
              onChange={(next) => handleQuestionChange(index, next)}
              onRemove={
                questions.length > 1 ? () => handleRemoveQuestion(index) : null
              }
              errors={questionErrorsByIndex[index]}
            />
          ))}
        </div>

        {questionsRootError ? (
          <p className="text-destructive text-xs">{questionsRootError}</p>
        ) : null}

        {questions.length < GATEWAY_DECISION_MODEL_MAX_QUESTIONS ? (
          <div>
            <TextActionButton text="Add question" onClick={handleAddQuestion} />
          </div>
        ) : null}
      </div>
    </>
  );
}

type DecisionModelGuardrailQuestionCardProps = {
  question: DecisionModelQuestionFormDraft;
  action: GatewayGuardrailUiAction;
  expanded: boolean;
  onExpandedChange: (expanded: boolean) => void;
  onChange: (question: DecisionModelQuestionFormDraft) => void;
  onRemove: (() => void) | null;
  errors?: QuestionDraftErrors;
};

function DecisionModelGuardrailQuestionCard({
  question,
  action,
  expanded,
  onExpandedChange,
  onChange,
  onRemove,
  errors,
}: DecisionModelGuardrailQuestionCardProps) {
  const id = useId();
  const hasErrors = Boolean(
    errors?.question ||
    errors?.criteriaTrue ||
    errors?.criteriaFalse ||
    errors?.threshold,
  );
  const summary = question.question.trim() || "Untitled question";
  const threshold = Number.isFinite(question.threshold)
    ? question.threshold
    : GATEWAY_DECISION_MODEL_DEFAULT_THRESHOLD;
  const thresholdPercent = Math.round(threshold * 100);
  const isBlockAction = action === "BLOCK";
  const actionLabel = isBlockAction ? "Block" : "Log";

  return (
    <CollapsibleCard
      open={expanded}
      onOpenChange={onExpandedChange}
      disabled={false}
      triggerTitle={expanded ? "Collapse question" : "Expand question"}
      header={
        <span className="grid min-w-0 flex-1 grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-x-2">
          <span
            className={cn(
              "truncate leading-none",
              !question.question.trim() && "text-muted-foreground italic",
            )}
            title={summary}
          >
            {summary}
          </span>
          <Badge
            color="filled"
            text={`${actionLabel} ≥ ${thresholdPercent}%`}
          />
          {hasErrors ? <Badge color="error" text="Needs attention" /> : null}
        </span>
      }
      actions={
        <span className="flex shrink-0 items-center pr-1">
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            className="hover:text-destructive"
            disabled={!onRemove}
            onClick={onRemove ?? undefined}
            title={
              onRemove ? "Remove question" : "At least one question is required"
            }
          >
            <Trash2 size="sm" color="default" />
          </Button>
        </span>
      }
    >
      <div className="flex flex-col gap-3.5 p-3.5">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${id}-question`}>Yes / no question</Label>
          <Textarea
            id={`${id}-question`}
            rows={3}
            value={question.question}
            onChange={(event) =>
              onChange({ ...question, question: event.target.value })
            }
            placeholder={QUESTION_PLACEHOLDER}
            aria-invalid={Boolean(errors?.question)}
            className={cn(
              "ph-no-capture",
              errors?.question && "border-destructive",
            )}
          />
          {errors?.question ? (
            <p className="text-destructive text-xs">{errors.question}</p>
          ) : null}
        </div>

        <BooleanCriteriaEditor
          criteria={question.criteria}
          onChange={(criteria) => onChange({ ...question, criteria })}
          errors={{
            true: errors?.criteriaTrue,
            false: errors?.criteriaFalse,
          }}
          yesPlaceholder={YES_CRITERIA_PLACEHOLDER}
          noPlaceholder={NO_CRITERIA_PLACEHOLDER}
        />

        <div className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between gap-2">
            <Label htmlFor={`${id}-threshold`}>Threshold</Label>
            <span className="text-muted-foreground font-mono text-xs tabular-nums">
              {thresholdPercent}%
            </span>
          </div>
          <SliderPrimitive.Root
            id={`${id}-threshold`}
            min={0}
            max={100}
            step={1}
            value={[thresholdPercent]}
            onValueChange={([nextPercent]) => {
              if (nextPercent !== undefined) {
                onChange({ ...question, threshold: nextPercent / 100 });
              }
            }}
            aria-label="Threshold"
            className="relative flex w-full touch-none items-center py-1 select-none"
          >
            <SliderPrimitive.Track
              className={cn(
                "relative h-1.5 w-full grow overflow-hidden rounded-full",
                isBlockAction ? "bg-destructive" : "bg-dark-yellow",
              )}
            >
              <SliderPrimitive.Range className="bg-border absolute h-full" />
            </SliderPrimitive.Track>
            <SliderPrimitive.Thumb className="bg-background border-foreground ring-offset-background focus-visible:ring-ring block size-4 rounded-full border-2 shadow-2xs transition-colors focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:outline-hidden" />
          </SliderPrimitive.Root>
          <div className="flex items-center justify-between text-xs">
            <span className="text-muted-foreground">Passes</span>
            <span
              className={cn(
                "font-medium",
                isBlockAction ? "text-destructive" : "text-dark-yellow",
              )}
            >
              {actionLabel}
            </span>
          </div>
          {errors?.threshold ? (
            <p className="text-destructive text-xs">{errors.threshold}</p>
          ) : null}
        </div>
      </div>
    </CollapsibleCard>
  );
}

function encodeModelOptionValue(connectionId: string, model: string): string {
  return `${connectionId}${MODEL_OPTION_SEPARATOR}${model}`;
}

function decodeModelOptionValue(
  value: string,
): { connectionId: string; model: string } | null {
  const separatorIndex = value.indexOf(MODEL_OPTION_SEPARATOR);
  if (separatorIndex <= 0) return null;
  const connectionId = value.slice(0, separatorIndex);
  const model = value.slice(separatorIndex + 1);
  if (!connectionId || !model) return null;
  return { connectionId, model };
}

function toQuestionDrafts(value: unknown): DecisionModelQuestionFormDraft[] {
  if (!Array.isArray(value) || value.length === 0) {
    return [
      {
        id: "q_1",
        question: "",
        criteria: { true: "", false: "" },
        threshold: GATEWAY_DECISION_MODEL_DEFAULT_THRESHOLD,
      },
    ];
  }
  return value.map((entry, index) => {
    const record =
      entry && typeof entry === "object"
        ? (entry as Record<string, unknown>)
        : {};
    const criteria =
      record.criteria && typeof record.criteria === "object"
        ? (record.criteria as Record<string, unknown>)
        : {};
    return {
      id:
        typeof record.id === "string" && record.id.trim().length > 0
          ? record.id
          : `q_${index + 1}`,
      question: typeof record.question === "string" ? record.question : "",
      criteria: {
        true: typeof criteria.true === "string" ? criteria.true : "",
        false: typeof criteria.false === "string" ? criteria.false : "",
      },
      threshold:
        typeof record.threshold === "number" &&
        Number.isFinite(record.threshold)
          ? record.threshold
          : GATEWAY_DECISION_MODEL_DEFAULT_THRESHOLD,
    };
  });
}

function nextQuestionId(
  questions: readonly DecisionModelQuestionFormDraft[],
): string {
  const used = new Set(questions.map((question) => question.id));
  let index = questions.length + 1;
  while (used.has(`q_${index}`)) index += 1;
  return `q_${index}`;
}

function readQuestionErrors(
  errors: FieldErrors,
): Record<number, QuestionDraftErrors> {
  const externalConfig = errors.externalConfig as
    | Record<string, unknown>
    | undefined;
  const rawQuestions = externalConfig?.questions;
  if (!Array.isArray(rawQuestions)) return {};
  const result: Record<number, QuestionDraftErrors> = {};
  rawQuestions.forEach((entry, index) => {
    if (!entry || typeof entry !== "object") return;
    const item = entry as Record<string, unknown>;
    const criteria = item.criteria as Record<string, unknown> | undefined;
    const questionError = extractErrorMessage(item.question);
    const criteriaTrueError = extractErrorMessage(criteria?.true);
    const criteriaFalseError = extractErrorMessage(criteria?.false);
    const thresholdError = extractErrorMessage(item.threshold);
    if (
      questionError ||
      criteriaTrueError ||
      criteriaFalseError ||
      thresholdError
    ) {
      result[index] = {
        question: questionError,
        criteriaTrue: criteriaTrueError,
        criteriaFalse: criteriaFalseError,
        threshold: thresholdError,
      };
    }
  });
  return result;
}

function readQuestionsRootError(errors: FieldErrors): string | undefined {
  const externalConfig = errors.externalConfig as
    | Record<string, unknown>
    | undefined;
  return extractErrorMessage(externalConfig?.questions);
}

function extractErrorMessage(field: unknown): string | undefined {
  if (!field || typeof field !== "object") return undefined;
  const message = (field as { message?: unknown }).message;
  return typeof message === "string" ? message : undefined;
}
