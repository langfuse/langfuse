/* eslint-disable no-nested-ternary -- Legacy UI usage retained during migration to design-system components. */
import { useRouter } from "next/router";
import Link from "next/link";
import { CardDescription } from "@/src/components/ui/card";
import {
  EvaluatorForm,
  useEvaluatorFormTemplate,
} from "@/src/features/evals/components/EvaluatorForm";
import { usePeekEvalConfigData } from "@/src/components/table/peek/hooks/usePeekEvalConfigData";
import { Tooltip } from "@/src/components/design-system/Tooltip/Tooltip";
import { UserCircle2Icon } from "@langfuse/icons";
import { StatusBadge } from "@/src/components/ui/StatusBadge/StatusBadge";
import { DeleteEvalConfigButton } from "@/src/components/deleteButton";
import { DeactivateEvalConfigDialogController } from "@/src/features/evals/components/DeactivateEvalConfigDialogController";
import { Switch } from "@/src/components/design-system/Switch/Switch";
import { useHasProjectAccess } from "@/src/features/rbac/utils/checkProjectAccess";
import { useState } from "react";
import { cn } from "@/src/utils/tailwind";
import { showSuccessToast } from "@/src/features/notifications/showSuccessToast";
import { api } from "@/src/utils/api";
import { EvaluatorPausedCallout } from "@/src/features/evals/components/EvaluatorPausedCallout";
import { EvaluatorStatus } from "@/src/features/evals/types";
import {
  requiresLegacyMigrationAction,
  isLegacyEvalTarget,
} from "@/src/features/evals/utils/typeHelpers";
import { useLazyEvaluatorExecutionCounts } from "@/src/features/evals/hooks/useLazyEvaluatorExecutionCounts";
import { TablePeekView } from "@/src/components/table/peek";
import { LangfuseIcon } from "@/src/components/design-system/LangfuseIcon/LangfuseIcon";
import { useEvalCapabilities } from "@/src/features/evals/hooks/useEvalCapabilities";
import { Banner } from "@/src/components/design-system/Banner/Banner";

const PeekViewEvaluatorConfigDetail = ({
  projectId,
  readOnly,
}: {
  projectId: string;
  readOnly: boolean;
}) => {
  const router = useRouter();
  const peekId = router.query.peek as string | undefined;
  const [isEditMode, setIsEditMode] = useState(false);
  const utils = api.useUtils();
  const { allowLegacy } = useEvalCapabilities(projectId);
  const { data: evalConfig } = usePeekEvalConfigData({
    jobConfigurationId: peekId,
    projectId,
  });
  const evalTemplate = useEvaluatorFormTemplate({
    evalTemplates: [],
    evalTemplate: evalConfig?.evalTemplate ?? undefined,
  });
  const lazyExecutionCounts = useLazyEvaluatorExecutionCounts({
    projectId,
    evaluatorId: evalConfig?.id,
    evaluator: evalConfig,
  });
  const hasAccess = useHasProjectAccess({
    projectId,
    scope: "evaluationRule:CUD",
  });

  if (!evalConfig) {
    return <div className="bg-skeleton h-full w-full rounded-none" />;
  }

  const displayStatus =
    lazyExecutionCounts.displayStatus ?? evalConfig.displayStatus;

  const evaluatorRequiresMigration = requiresLegacyMigrationAction({
    targetObject: evalConfig.targetObject,
    status: evalConfig.status,
    timeScope: Array.isArray(evalConfig.timeScope) ? evalConfig.timeScope : [],
  });
  const legacyEditingDisabled =
    isLegacyEvalTarget(evalConfig.targetObject) && !allowLegacy;
  const showLegacyReadOnlyNotice =
    isLegacyEvalTarget(evalConfig.targetObject) &&
    (readOnly || legacyEditingDisabled);
  const editModeDisabled = readOnly || !hasAccess || legacyEditingDisabled;
  const editModeDisabledReason = (() => {
    if (readOnly) {
      return "This legacy evaluator is inactive and can only be viewed or deleted";
    }
    if (legacyEditingDisabled) {
      return "Deprecated evaluators are only available in read-only mode";
    }
    return undefined;
  })();

  const isEvaluatorActive = evalConfig.status === EvaluatorStatus.ACTIVE;
  const reactivationBlocked =
    !isEvaluatorActive &&
    isLegacyEvalTarget(evalConfig.targetObject) &&
    !allowLegacy;
  const reactivationBlockedTitle = reactivationBlocked
    ? "Deprecated evaluators cannot be reactivated. Migrate to the new evaluators instead."
    : undefined;

  return (
    <div className="grid h-full flex-1 grid-rows-[auto_auto_1fr] gap-2 overflow-hidden p-3 contain-layout">
      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <div className="flex flex-row items-center gap-2">
            <span className="max-h-fit text-lg font-bold">Configuration</span>
            <div className="flex items-center gap-2">
              <StatusBadge type={displayStatus.toLowerCase()} isLive />
              {!readOnly ? (
                <DeactivateEvalConfigDialogController
                  projectId={projectId}
                  evalConfig={evalConfig}
                  // Status changes remount the form below; drop edit mode so
                  // in-progress form state cannot fight the new status.
                  onStatusChange={() => setIsEditMode(false)}
                >
                  {({ disabled, onClick }) => (
                    <div className="flex items-center">
                      <Switch
                        disabled={disabled}
                        checked={isEvaluatorActive}
                        color="green"
                        onClick={onClick}
                        {...(reactivationBlockedTitle
                          ? { title: reactivationBlockedTitle }
                          : {})}
                      />
                    </div>
                  )}
                </DeactivateEvalConfigDialogController>
              ) : null}
            </div>
          </div>
          <div className="flex items-center gap-2">
            {evaluatorRequiresMigration && (
              <span className="bg-light-yellow text-dark-yellow inline-flex w-fit shrink-0 items-center rounded-full px-2 py-0.5 text-xs font-bold whitespace-nowrap">
                Deprecated
              </span>
            )}
            <span
              className={cn(
                "text-sm",
                isEditMode ? "" : "text-muted-foreground",
              )}
            >
              Edit Mode
            </span>
            <Switch
              disabled={editModeDisabled}
              checked={isEditMode}
              onCheckedChange={setIsEditMode}
              title={editModeDisabledReason}
            />
            <DeleteEvalConfigButton
              aria-label="delete"
              itemId={evalConfig.id}
              projectId={projectId}
              deleteConfirmation={evalConfig.scoreName}
              // The peek only exists on the evals list page; redirecting there
              // drops the peek query params and closes it after deletion.
              redirectUrl={`/project/${projectId}/evals/legacy`}
              icon
              variant="ghost"
              size="icon-xs"
              title="Delete"
            />
          </div>
        </div>

        {showLegacyReadOnlyNotice ? (
          <Banner variant="warning" title="Legacy evaluator is read-only">
            This evaluator uses a legacy target that the current rule editor
            cannot represent safely. You can review or delete it here, but it
            cannot be edited or reactivated.
          </Banner>
        ) : null}
      </div>

      {evalConfig.blockedAt && (
        <EvaluatorPausedCallout
          projectId={projectId}
          evalConfig={evalConfig}
          blockedAt={evalConfig.blockedAt}
          allowReactivation={!readOnly && !legacyEditingDisabled}
        />
      )}

      <CardDescription className="flex items-center text-sm">
        <span className="mr-2 text-sm font-bold">Referenced Evaluator</span>
        {evalConfig.evalTemplate && (
          <span className="mr-1 flex min-h-6 items-center">
            <Link
              className="text-link hover:text-link-hover inline-block max-w-full truncate align-middle text-xs leading-normal font-bold"
              href={`/project/${projectId}/evals/templates/${evalConfig.evalTemplate.id}`}
              title={evalConfig.evalTemplate.name}
              prefetch={false}
            >
              {evalConfig.evalTemplate.name}
            </Link>
          </span>
        )}
        {evalConfig.evalTemplate && (
          <Tooltip label={evalConfig.evalTemplate.partner ?? "Langfuse"}>
            {({ getTriggerProps }) => (
              <button type="button" {...getTriggerProps()}>
                {evalConfig.evalTemplate?.projectId === null ? (
                  <LangfuseIcon size={16} />
                ) : (
                  <UserCircle2Icon size="base" />
                )}
              </button>
            )}
          </Tooltip>
        )}
      </CardDescription>
      <div className="flex max-h-full w-full flex-col items-start justify-between space-y-2 overflow-y-auto pb-4">
        {evalConfig.evalTemplate ? (
          evalTemplate ? (
            <EvaluatorForm
              key={`${evalConfig.id}-${evalConfig.updatedAt}-${isEditMode}`}
              projectId={projectId}
              evalTemplate={evalTemplate}
              existingEvaluator={{
                ...evalConfig,
                evalTemplate: evalConfig.evalTemplate,
              }}
              mode="edit"
              disabled={!isEditMode}
              shouldWrapVariables={true}
              useDialog={false}
              onFormSuccess={() => {
                setIsEditMode(false);
                utils.evals.invalidate();
                // oxlint-disable-next-line typescript/no-deprecated -- Legacy evaluator update confirmation toast.
                showSuccessToast({
                  operation: "evaluator.update",
                  title: "Running Evaluator updated",
                  description: "The evaluator configuration has been updated.",
                });
              }}
            />
          ) : null
        ) : (
          <Banner variant="warning" title="Referenced evaluator unavailable">
            This legacy rule no longer has an evaluator attached, so its
            evaluator configuration cannot be displayed.
          </Banner>
        )}
      </div>
    </div>
  );
};

export const TablePeekViewEvaluatorConfigDetail = (
  props: Omit<
    React.ComponentProps<typeof TablePeekView>,
    "children" | "title"
  > & {
    projectId: string;
    readOnly: boolean;
  },
) => {
  const { projectId, readOnly, ...peekProps } = props;

  return (
    <TablePeekView {...peekProps}>
      <PeekViewEvaluatorConfigDetail
        projectId={projectId}
        readOnly={readOnly}
      />
    </TablePeekView>
  );
};
