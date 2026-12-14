/* eslint-disable no-nested-ternary */
/* eslint-disable @repo/no-null-render */
import {
  EvalTemplateType,
  EvalTargetObject,
  type FilterState,
  type ObservationVariableMapping,
} from "@langfuse/shared";
import { Callout } from "@/src/components/design-system/Callout/Callout";
import { DropdownIndicator } from "@/src/components/design-system/DropdownIndicator/DropdownIndicator";
import Link from "next/link";
import type { RuleNeedingOverride } from "@/src/features/evals/v2/fns/rules/traceTranscriptAssignments";
import { getRuleNavigationUrl } from "@/src/features/evals/v2/utils/ruleNavigation";
import { useCallback, useMemo, useRef, useState } from "react";
import { PopoverTrigger } from "@/src/components/ui/popover";
import { selectTriggerButtonClassName } from "@/src/components/ui/select";
import {
  EvaluatorSavedDialog,
  type EvaluatorSavedMode,
} from "@/src/features/evals/v2/components/Evaluators/EvaluatorSavedDialog/EvaluatorSavedDialog";
import { EvaluatorSavedCostSummary } from "@/src/features/evals/v2/components/Evaluators/EvaluatorSavedDialog/EvaluatorSavedCostSummary";
import { CreateRuleDialog } from "@/src/features/evals/v2/components/Rules/CreateRuleDialog/CreateRuleDialog";
import { EvaluationRulePicker } from "@/src/features/evals/v2/components/Rules/EvaluationRulePicker/EvaluationRulePicker";
import { RuleFilterPills } from "@/src/features/evals/v2/components/Rules/RuleFilterPills/RuleFilterPills";
import { useActivationEstimate } from "@/src/features/evals/v2/hooks/useActivationEstimate";
import { useEvalCapture } from "@/src/features/evals/v2/hooks/useEvalCapture";
import { api, type RouterOutputs } from "@/src/utils/api";
import { trpcErrorToast } from "@/src/utils/trpcErrorToast";
import { cn } from "@/src/utils/tailwind";
import { classifySampleFiltersForRule } from "@/src/features/evals/v2/fns/rules/classifySampleFiltersForRule";
import { getFilterAnalyticsProperties } from "@/src/features/evals/v2/fns/getFilterAnalyticsProperties";
import { EvaluatorSavedRuleFilterPreview } from "@/src/features/evals/v2/components/Evaluators/EvaluatorSavedDialog/EvaluatorSavedRuleFilterPreview";
import { EvaluatorBackfillSettings } from "@/src/features/evals/v2/components/Evaluators/EvaluatorBackfillSettings/EvaluatorBackfillSettings";
import { useEvaluatorSavedBackfill } from "@/src/features/evals/v2/components/Evaluators/EvaluatorSavedDialogContainer/hooks/useEvaluatorSavedBackfill";
import type { createEvalOnboardingAnalytics } from "@/src/features/evals/v2/fns/createEvalOnboardingAnalytics";

type Rule = RouterOutputs["evalsV2"]["rules"]["list"]["rules"][number];
type DialogPhase = "saved" | "closing-saved" | "create-rule" | "closed";

type EvaluatorSavedDialogEvaluator = {
  id: string;
  name: string;
  type: EvalTemplateType;
  defaultVariableMapping: ObservationVariableMapping[];
  sampleFilter: FilterState;
  hasCompletedTestCall?: boolean;
  testRunCostUsd?: number | null;
  /** Defaults to observations. */
  targetObject?:
    | typeof EvalTargetObject.EVENT
    | typeof EvalTargetObject.TRACE_TRANSCRIPT;
};

export function EvaluatorSavedDialogContainer({
  projectId,
  evaluator,
  rulesNeedingOverride = [],
  onboardingAnalytics,
  onDismiss,
  onFinish,
}: {
  projectId: string;
  evaluator: EvaluatorSavedDialogEvaluator;
  rulesNeedingOverride?: RuleNeedingOverride[];
  onboardingAnalytics: ReturnType<typeof createEvalOnboardingAnalytics> | null;
  onDismiss: () => Promise<void>;
  onFinish: () => Promise<void>;
}) {
  const capture = useEvalCapture();
  const utils = api.useUtils();
  const isTraceTranscript =
    evaluator.targetObject === EvalTargetObject.TRACE_TRANSCRIPT;
  const ruleTargetObjects = isTraceTranscript
    ? [EvalTargetObject.TRACE_TRANSCRIPT]
    : [EvalTargetObject.EVENT, EvalTargetObject.EXPERIMENT];
  const activation = useActivationEstimate({ projectId });
  const requestActivation = activation.requestActivation;
  const setActivationSampling = activation.setSampling;
  const [dialogPhase, setDialogPhase] = useState<DialogPhase>("saved");
  const [mode, setMode] = useState<EvaluatorSavedMode>("test-filters");
  const [rulePickerOpen, setRulePickerOpen] = useState(false);
  const [selectedRuleId, setSelectedRuleId] = useState<
    string | null | undefined
  >(undefined);
  const [isEstimating, setIsEstimating] = useState(false);
  const [testFilterSampling, setTestFilterSampling] = useState(1);
  const [isCompleting, setIsCompleting] = useState(false);
  const [overrideWarningDismissed, setOverrideWarningDismissed] =
    useState(false);
  const estimateRequestId = useRef(0);
  const initialEstimateRequested = useRef(false);
  const createRuleHandoffPending = useRef(false);
  const ruleCreatedInEditor = useRef(false);
  const hasRequestedMissingCostTest = useRef(
    evaluator.hasCompletedTestCall ?? false,
  );
  const claimMissingCostTest = useCallback(() => {
    if (hasRequestedMissingCostTest.current) return false;
    hasRequestedMissingCostTest.current = true;
    return true;
  }, []);
  const resetMissingCostTest = useCallback(() => {
    hasRequestedMissingCostTest.current = false;
  }, []);
  const missingCostTestRequest = useRef<Promise<void> | null>(null);
  const activeRules = api.evalsV2.rules.list.useQuery(
    {
      projectId,
      page: 1,
      limit: 100,
      enabled: true,
      targetObjects: ruleTargetObjects,
    },
    { enabled: dialogPhase === "saved" },
  );
  const inactiveRules = api.evalsV2.rules.list.useQuery(
    {
      projectId,
      page: 1,
      limit: 100,
      enabled: false,
      targetObjects: ruleTargetObjects,
    },
    { enabled: dialogPhase === "saved" },
  );
  const historicEvaluationLimit = api.evals.globalJobConfigs.useQuery({
    projectId,
  });
  const backfill = useEvaluatorSavedBackfill({
    projectId,
    evaluatorId: evaluator.id,
    knownTestRunCostUsd: evaluator.testRunCostUsd ?? undefined,
    historicEvaluationLimit: historicEvaluationLimit.data,
    claimMissingCostTest,
    resetMissingCostTest,
  });
  const availableRules = useMemo(
    () =>
      [
        ...(activeRules.data?.rules ?? []),
        ...(inactiveRules.data?.rules ?? []),
      ].sort(
        (left, right) => right.assignments.length - left.assignments.length,
      ),
    [activeRules.data?.rules, inactiveRules.data?.rules],
  );
  const rulesPending = activeRules.isPending || inactiveRules.isPending;
  const {
    supportedFilters: supportedRuleFilters,
    unsupportedReasons: unsupportedRuleFilterReasons,
  } = useMemo(
    () =>
      classifySampleFiltersForRule(
        evaluator.sampleFilter,
        isTraceTranscript
          ? EvalTargetObject.TRACE_TRANSCRIPT
          : EvalTargetObject.EVENT,
      ),
    [evaluator.sampleFilter, isTraceTranscript],
  );
  const selectedRule = availableRules.find(
    (rule) => rule.id === selectedRuleId,
  );
  const attach = api.evalsV2.rules.attach.useMutation({
    onError: (error) => trpcErrorToast(error, "evaluator_rule.attach"),
  });
  const createOrAttachFromEvaluatorFilters =
    api.evalsV2.rules.createOrAttachFromEvaluatorFilters.useMutation({
      onError: (error) => trpcErrorToast(error, "evaluator_rule.create"),
    });

  const finish = async () => {
    await onFinish();
  };

  const invalidateRuleQueries = async () => {
    await Promise.all([
      utils.evalsV2.rules.list.invalidate({ projectId }),
      utils.evalsV2.rules.filterOptions.invalidate({ projectId }),
      utils.evalsV2.rules.listRulesForEvaluator.invalidate({
        projectId,
        evaluatorId: evaluator.id,
      }),
      utils.evalsV2.list.invalidate({ projectId }),
    ]);
  };

  const attachToRule = async (rule: Rule) => {
    const currentAssignments =
      await utils.client.evalsV2.rules.listRulesForEvaluator.query({
        projectId,
        evaluatorId: evaluator.id,
      });
    const isAlreadyAttached = currentAssignments.some(
      (assignment) => assignment.evaluationRule.id === rule.id,
    );
    if (!isAlreadyAttached) {
      await attach.mutateAsync({
        projectId,
        ruleId: rule.id,
        evaluatorId: evaluator.id,
        variableMapping: null,
        enableRule: !rule.enabled,
      });
      capture("evaluation_rules:attach_evaluator", {
        evaluatorCount: 1,
        source: "evaluator_create",
        targetObject: evaluator.targetObject,
        evaluatorTypes: [evaluator.type],
      });
    }
    const currentRule = await utils.client.evalsV2.rules.get.query({
      projectId,
      ruleId: rule.id,
    });
    if (!isTraceTranscript) {
      await backfill.schedule(
        { filter: currentRule.filter, sampling: currentRule.sampling },
        backfill.executionRange,
      );
    }
    onboardingAnalytics?.completeOnboarding({
      executionPath: "existing_rule",
      hasBackfill: backfill.enabled,
      samplingPercent: Math.round(currentRule.sampling * 100),
    });
    await invalidateRuleQueries();
    await finish();
  };

  const resolveFromTestFilters = async () => {
    const sampling = testFilterSampling;
    const result = await createOrAttachFromEvaluatorFilters.mutateAsync({
      projectId,
      evaluatorId: evaluator.id,
      filter: supportedRuleFilters,
      sampling,
      ...(isTraceTranscript
        ? { targetObject: EvalTargetObject.TRACE_TRANSCRIPT }
        : {}),
    });
    if (result.action === "created") {
      capture("evaluation_rules:create", {
        assignmentCount: 1,
        ...getFilterAnalyticsProperties(supportedRuleFilters),
        samplingPercent: Math.round(sampling * 100),
        isEnabled: true,
        source: "evaluator_create_test_filters",
        targetObject: evaluator.targetObject,
        evaluatorTypes: [evaluator.type],
      });
    } else {
      capture("evaluation_rules:attach_evaluator", {
        evaluatorCount: 1,
        source: "evaluator_create_test_filters",
        targetObject: evaluator.targetObject,
        evaluatorTypes: [evaluator.type],
      });
    }
    if (!isTraceTranscript) {
      await backfill.schedule(
        { filter: supportedRuleFilters, sampling },
        backfill.executionRange,
      );
    }
    onboardingAnalytics?.completeOnboarding({
      executionPath: "test_filters",
      hasBackfill: backfill.enabled,
      samplingPercent: Math.round(sampling * 100),
    });
    await invalidateRuleQueries();
    await finish();
  };

  const requestEstimate = useCallback(
    async ({ filter, sampling }: { filter: FilterState; sampling: number }) => {
      // Cost estimates only cover observation targets.
      if (isTraceTranscript) return;
      const requestId = ++estimateRequestId.current;
      // Stay in the loading state for the whole request: the numbers on screen
      // belong to the previous scope, so a rule switch must not show the old
      // match count and cost under the newly selected rule.
      setIsEstimating(true);
      try {
        if (missingCostTestRequest.current) {
          await missingCostTestRequest.current;
        }
        if (estimateRequestId.current !== requestId) return;

        const shouldRunMissingTest = claimMissingCostTest();
        let finishMissingCostTestRequest: (() => void) | undefined;
        if (shouldRunMissingTest) {
          missingCostTestRequest.current = new Promise<void>((resolve) => {
            finishMissingCostTestRequest = resolve;
          });
        }

        let result: Awaited<ReturnType<typeof requestActivation>>;
        try {
          result = await requestActivation(
            {
              targets: [
                {
                  evaluatorId: evaluator.id,
                  evaluatorName: evaluator.name,
                  filter,
                  sampling,
                },
              ],
              title: "Review evaluator cost",
              description: "",
              confirmLabel: "Continue",
              onConfirm: async () => undefined,
            },
            {
              shouldRunMissingTest,
              ...(evaluator.testRunCostUsd !== null &&
              evaluator.testRunCostUsd !== undefined
                ? { knownTestRunCostUsd: evaluator.testRunCostUsd }
                : {}),
            },
          );
        } finally {
          finishMissingCostTestRequest?.();
          if (shouldRunMissingTest) missingCostTestRequest.current = null;
        }
        if (estimateRequestId.current !== requestId) return;
        if (shouldRunMissingTest && result?.matchingObservations === 0) {
          resetMissingCostTest();
        }
      } finally {
        if (estimateRequestId.current === requestId) setIsEstimating(false);
      }
    },
    [
      claimMissingCostTest,
      evaluator.id,
      evaluator.name,
      evaluator.testRunCostUsd,
      isTraceTranscript,
      requestActivation,
      resetMissingCostTest,
    ],
  );

  const requestInitialEstimate = () => {
    if (initialEstimateRequested.current) return;
    initialEstimateRequested.current = true;
    requestEstimate({
      filter: supportedRuleFilters,
      sampling: testFilterSampling,
    }).catch(() => undefined);
  };

  const openCreateRule = () => {
    createRuleHandoffPending.current = true;
    setDialogPhase("closing-saved");
  };

  const completeCreateRuleHandoff = () => {
    if (!createRuleHandoffPending.current) return;
    createRuleHandoffPending.current = false;
    setDialogPhase("closed");
    window.requestAnimationFrame(() => setDialogPhase("create-rule"));
  };

  const selectExistingRule = useCallback(
    (rule: Rule) => {
      setSelectedRuleId(rule.id);
      setActivationSampling(rule.sampling);
      requestEstimate({ filter: rule.filter, sampling: rule.sampling }).catch(
        () => undefined,
      );
      if (backfill.enabled) {
        backfill
          .requestEstimate({ filter: rule.filter, sampling: rule.sampling })
          .catch(() => undefined);
      }
    },
    [backfill, requestEstimate, setActivationSampling],
  );

  const selectNewRule = () => {
    estimateRequestId.current += 1;
    setIsEstimating(false);
    setSelectedRuleId(null);
    backfill.clearScope();
  };

  const handleModeChange = (nextMode: EvaluatorSavedMode) => {
    if (nextMode !== mode) {
      onboardingAnalytics?.track("eval:onboarding_scope_changed", {
        scope: nextMode === "test-filters" ? "test_filters" : "different_scope",
      });
    }
    const modeChangeRequestId = ++estimateRequestId.current;
    setIsEstimating(false);
    setMode(nextMode);

    if (nextMode === "different-scope") {
      const selectMostUsedRule = (rules: Rule[]) => {
        if (estimateRequestId.current !== modeChangeRequestId) return;
        const mostUsedRule = rules[0];
        if (mostUsedRule) {
          selectExistingRule(mostUsedRule);
          return;
        }
        setSelectedRuleId(null);
        backfill.clearScope();
      };

      if (rulesPending) {
        setSelectedRuleId(undefined);
        Promise.all([activeRules.refetch(), inactiveRules.refetch()])
          .then(([activeResult, inactiveResult]) =>
            selectMostUsedRule(
              [
                ...(activeResult.data?.rules ?? []),
                ...(inactiveResult.data?.rules ?? []),
              ].sort(
                (left, right) =>
                  right.assignments.length - left.assignments.length,
              ),
            ),
          )
          .catch(() => selectMostUsedRule([]));
        return;
      }

      selectMostUsedRule(availableRules);
      return;
    }

    setSelectedRuleId(undefined);
    setActivationSampling(testFilterSampling);
    requestEstimate({
      filter: supportedRuleFilters,
      sampling: testFilterSampling,
    }).catch(() => undefined);
    if (backfill.enabled) {
      backfill
        .requestEstimate({
          filter: supportedRuleFilters,
          sampling: testFilterSampling,
        })
        .catch(() => undefined);
    }
  };

  const currentBackfillScope = (() => {
    if (mode === "test-filters") {
      return { filter: supportedRuleFilters, sampling: testFilterSampling };
    }
    if (selectedRule) {
      return { filter: selectedRule.filter, sampling: selectedRule.sampling };
    }
    return null;
  })();

  const handlePrimaryAction = () => {
    if (mode === "test-filters") {
      capture("evaluators:saved_dialog_submit", {
        action: "test_filters",
        targetObject: evaluator.targetObject,
        hasBackfill: backfill.enabled,
        backfillWindow: backfill.enabled ? backfill.window : undefined,
        backfillMaxItems: backfill.enabled
          ? backfill.effectiveMaxItems
          : undefined,
      });
      setIsCompleting(true);
      resolveFromTestFilters().catch(() => setIsCompleting(false));
      return;
    }
    if (selectedRule) {
      capture("evaluators:saved_dialog_submit", {
        action: "existing_rule",
        targetObject: evaluator.targetObject,
        hasBackfill: backfill.enabled,
        backfillWindow: backfill.enabled ? backfill.window : undefined,
        backfillMaxItems: backfill.enabled
          ? backfill.effectiveMaxItems
          : undefined,
      });
      setIsCompleting(true);
      attachToRule(selectedRule).catch(() => setIsCompleting(false));
    } else {
      capture("evaluators:saved_dialog_submit", {
        action: "new_rule",
        targetObject: evaluator.targetObject,
        hasBackfill: false,
      });
      onboardingAnalytics?.track("eval:onboarding_create_rule_opened", {});
      openCreateRule();
    }
  };

  const rulePicker = (
    <EvaluationRulePicker
      open={rulePickerOpen}
      onOpenChange={setRulePickerOpen}
      disabledRules={[]}
      availableRules={availableRules}
      loading={rulesPending}
      onSelectAvailableRule={selectExistingRule}
      onCreateRule={selectNewRule}
    >
      {() => (
        <PopoverTrigger asChild>
          <button
            type="button"
            className={cn(selectTriggerButtonClassName, "w-full min-w-0")}
          >
            <span
              className="truncate"
              title={
                selectedRule?.name ??
                (selectedRuleId === null ? "New rule" : "Select a rule")
              }
            >
              {selectedRule?.name ??
                (selectedRuleId === null ? "New rule" : "Select a rule")}
            </span>
            <DropdownIndicator />
          </button>
        </PopoverTrigger>
      )}
    </EvaluationRulePicker>
  );

  const modeContentByMode = {
    "test-filters": (
      <EvaluatorSavedRuleFilterPreview
        filter={evaluator.sampleFilter}
        unsupportedReasons={unsupportedRuleFilterReasons}
      />
    ),
    "different-scope": (
      <div className="min-w-0 space-y-3">
        {rulePicker}
        {selectedRule ? (
          <>
            <RuleFilterPills
              filter={selectedRule.filter}
              display="search-bar"
            />
            {selectedRule.assignments.length > 0 ? (
              <p className="text-muted-foreground text-sm">
                Already attached to:{" "}
                {selectedRule.assignments
                  .map(({ evaluator }) => evaluator.name)
                  .join(", ")}
              </p>
            ) : null}
          </>
        ) : selectedRuleId === null ? (
          <p className="text-muted-foreground text-sm">
            Continue to the rule editor to create a rule for this evaluator.
          </p>
        ) : null}
      </div>
    ),
  };

  const hasConfiguredScope = mode === "test-filters" || Boolean(selectedRule);
  // Trace transcripts have no batch evaluation path yet, so there is nothing to backfill.
  const backfillContent = isTraceTranscript ? undefined : (
    <EvaluatorBackfillSettings
      enabled={backfill.enabled}
      canEnable={hasConfiguredScope}
      selectedWindow={backfill.window}
      range={backfill.range}
      maxItems={backfill.effectiveMaxItems}
      maxAllowedItems={backfill.allowedItems}
      matchingObservations={backfill.matchingObservations}
      sampling={currentBackfillScope?.sampling ?? 1}
      isEstimating={backfill.isEstimating}
      onEnabledChange={(enabled) => {
        onboardingAnalytics?.track("eval:onboarding_historic_eval_toggled", {
          isEnabled: enabled,
        });
        backfill.setEnabled(enabled, currentBackfillScope);
      }}
      onWindowChange={(window) =>
        backfill.updateWindow(window, currentBackfillScope)
      }
      onRangeChange={(range) =>
        backfill.updateRange(range, currentBackfillScope)
      }
      onMaxItemsChange={backfill.setMaxItems}
    />
  );
  const costSummary = hasConfiguredScope ? (
    <EvaluatorSavedCostSummary
      estimates={activation.estimate.estimates}
      unavailableEstimateCount={activation.estimate.unavailableEstimateCount}
      matchingObservations={activation.estimate.matchingObservations}
      sampling={
        activation.estimate.sampling ??
        selectedRule?.sampling ??
        testFilterSampling
      }
      isEstimating={isEstimating}
      evaluatorType={evaluator.type}
      targetObject={evaluator.targetObject}
      backfill={
        backfill.enabled
          ? {
              enabled: true,
              matchingObservations: backfill.matchingObservations,
              maxItems: backfill.effectiveMaxItems,
              testRunCostUsd: backfill.testRunCostUsd,
              isEstimating: backfill.isEstimating,
            }
          : { enabled: false }
      }
      onSamplingChange={
        mode === "test-filters"
          ? (sampling) => {
              setTestFilterSampling(sampling);
              setActivationSampling(sampling);
              onboardingAnalytics?.track(
                "eval:onboarding_sampling_changed",
                {},
                { onceKey: "sampling_changed" },
              );
            }
          : null
      }
    />
  ) : evaluator.type !== EvalTemplateType.CODE && !isTraceTranscript ? (
    <div className="space-y-2">
      <h3 className="text-sm font-bold">Cost estimate</h3>
      <p className="text-muted-foreground text-sm">
        Costs will be estimated in the rule editor.
      </p>
    </div>
  ) : null;

  const overrideWarning =
    rulesNeedingOverride.length > 0 && !overrideWarningDismissed ? (
      <Callout
        variant="warning"
        align="top"
        actions={[]}
        onDismiss={() => setOverrideWarningDismissed(true)}
      >
        <div>
          <p>
            These rules inherit this evaluator&apos;s mapping, but their scope
            can&apos;t read it. Set an override mapping on each:
          </p>
          <ul className="mt-1 list-disc pl-4">
            {rulesNeedingOverride.map((rule) => (
              <li key={rule.id}>
                <Link
                  className="text-link hover:text-link-hover inline-block max-w-full truncate align-middle text-xs leading-normal font-bold"
                  href={getRuleNavigationUrl({
                    projectId,
                    ruleId: rule.id,
                    targetObject: rule.targetObject,
                    enabled: rule.enabled,
                  })}
                  title={rule.name}
                  prefetch={false}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {rule.name}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      </Callout>
    ) : null;

  if (dialogPhase === "saved" || dialogPhase === "closing-saved") {
    return (
      <EvaluatorSavedDialog
        open={dialogPhase === "saved"}
        mode={mode}
        modeContentByMode={modeContentByMode}
        backfillContent={backfillContent}
        warning={overrideWarning}
        costSummary={costSummary}
        targetObject={evaluator.targetObject}
        canSubmit={
          !isEstimating &&
          !isCompleting &&
          (!backfill.enabled || !backfill.isEstimating) &&
          (!backfill.enabled || historicEvaluationLimit.isSuccess) &&
          (mode === "test-filters" || selectedRuleId !== undefined)
        }
        isSubmitting={
          attach.isPending ||
          createOrAttachFromEvaluatorFilters.isPending ||
          backfill.isScheduling ||
          isCompleting
        }
        primaryActionLabel={
          mode === "test-filters"
            ? "Execute"
            : selectedRule
              ? "Execute"
              : "Open rule editor"
        }
        onModeChange={handleModeChange}
        onOpenAutoFocus={requestInitialEstimate}
        onDismiss={() => {
          onboardingAnalytics?.track("eval:onboarding_execution_skipped", {
            method: "dialog_dismissed",
          });
          createRuleHandoffPending.current = false;
          setDialogPhase("closed");
          onDismiss().catch((error) =>
            trpcErrorToast(error, "evaluator_saved_dialog.dismiss"),
          );
        }}
        onSecondaryAction={() => {
          onboardingAnalytics?.track("eval:onboarding_execution_skipped", {
            method: "skip_button",
          });
          setDialogPhase("closed");
          finish().catch((error) =>
            trpcErrorToast(error, "evaluator_saved_dialog.finish"),
          );
        }}
        onPrimaryAction={handlePrimaryAction}
        onCloseAnimationEnd={completeCreateRuleHandoff}
      />
    );
  }
  if (dialogPhase === "create-rule") {
    return (
      <CreateRuleDialog
        projectId={projectId}
        open
        onOpenChange={(open) => {
          if (!open) {
            if (!ruleCreatedInEditor.current) {
              onboardingAnalytics?.track("eval:onboarding_execution_skipped", {
                method: "rule_editor_closed",
              });
            }
            setDialogPhase("closed");
            finish().catch(() => undefined);
          }
        }}
        onCreated={() => {
          ruleCreatedInEditor.current = true;
          onboardingAnalytics?.completeOnboarding({
            executionPath: "new_rule",
            hasBackfill: false,
          });
        }}
        initialEvaluator={{ ...evaluator, initialVariableMapping: null }}
        {...(isTraceTranscript
          ? {
              targetObject: EvalTargetObject.TRACE_TRANSCRIPT,
              lockScope: true,
              initialFilter: supportedRuleFilters,
            }
          : {})}
        successNotification="none"
      />
    );
  }
  return null;
}
