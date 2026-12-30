import React, { useRef, useState } from "react";
import { useFormState, useWatch, type UseFormReturn } from "react-hook-form";
import { useStore } from "zustand";
import {
  isPresent,
  TEXT_SCORE_MAX_LENGTH,
  type ScoreConfigDomain,
} from "@langfuse/shared";
import {
  MessageCircleMore,
  MessageCircle,
  MoreHorizontal,
  Trash,
} from "@langfuse/icons";
import { Button } from "@/src/components/ui/button";
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/src/components/ui/form";
import { Input } from "@/src/components/ui/input";
import { Textarea } from "@/src/components/ui/textarea";
import {
  Popover,
  PopoverClose,
  PopoverContent,
  PopoverTrigger,
} from "@/src/components/ui/popover";
import { Badge } from "@/src/components/design-system/Badge/Badge";
import {
  ControlledDropdownMenu,
  type DropdownMenuItemDefinition,
} from "@/src/components/design-system/ControlledDropdownMenu/ControlledDropdownMenu";
import { DisabledActionTooltip } from "@/src/components/design-system/DisabledActionTooltip/DisabledActionTooltip";
import { Tooltip } from "@/src/components/design-system/Tooltip/Tooltip";
import { ScoreConfigDescription } from "./ScoreConfigDescription";
import { CategoricalScoreInput } from "@/src/features/scores/components/CategoricalScoreInput";
import {
  formatScoreRange,
  isTextDataType,
  isNumericDataType,
  isScoreUnsaved,
} from "@/src/features/scores/lib/helpers";
import { enrichCategoryOptionsWithStaleScoreValue } from "@/src/features/scores/lib/annotationFormHelpers";
import { getAnnotationTargetType } from "@/src/features/scores/lib/annotationAnalytics";
import type { AnnotationFormActions } from "@/src/features/scores/actions/annotationFormActions";
import type {
  AnnotateFormSchemaType,
  PreparedAnnotationTarget,
} from "@/src/features/scores/types";
import { cn } from "@/src/utils/tailwind";

const NO_SCORE_PERMISSION_LABEL = "You don't have permission to create scores.";

function CommentField({
  savedComment,
  localValue,
  onValueChange,
  disabled,
  readOnly = false,
  loading,
  onSave,
}: {
  savedComment: string | null;
  localValue: string;
  onValueChange: (value: string | null) => void;
  disabled: boolean;
  readOnly?: boolean;
  loading: boolean;
  onSave: (comment: string | null) => void;
}) {
  const actionsDisabled = disabled || readOnly;
  const hasChanges = localValue.trim() !== (savedComment || "");

  return (
    <div className="relative">
      <div className="mb-1 flex items-center justify-between">
        <FormLabel className="text-sm">Score Comment</FormLabel>
        <div className="relative">
          {savedComment && (
            <PopoverClose asChild>
              <Button
                variant="ghost"
                type="button"
                size="icon-xs"
                disabled={actionsDisabled}
                loading={loading}
                onClick={() => {
                  if (actionsDisabled) return;
                  onSave(null);
                  onValueChange(null);
                }}
              >
                <Trash size="sm" color="default" />
              </Button>
            </PopoverClose>
          )}
        </div>
      </div>
      <Textarea
        className={cn(
          "text-xs",
          readOnly && "bg-muted/50 cursor-default opacity-80",
        )}
        value={localValue}
        onChange={(e) => {
          if (actionsDisabled) return;
          onValueChange(e.target.value);
        }}
        disabled={disabled}
        readOnly={readOnly}
      />

      {hasChanges && (
        <div className="mt-2 flex justify-end gap-1">
          <PopoverClose asChild>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              className="text-xs"
              disabled={actionsDisabled}
              loading={loading}
              onClick={() => {
                onValueChange(null);
              }}
            >
              Discard Changes
            </Button>
          </PopoverClose>
          <PopoverClose asChild>
            <Button
              type="button"
              size="sm"
              className="text-xs"
              disabled={actionsDisabled}
              loading={loading}
              onClick={() => {
                if (actionsDisabled) return;
                onSave(localValue);
                onValueChange(null);
              }}
            >
              Save Changes
            </Button>
          </PopoverClose>
        </div>
      )}
    </div>
  );
}

export function AnnotationScoreRow({
  form,
  actions,
  index,
  fieldKey,
  target,
  config,
  showTarget,
  formRootRef,
  commentSaving,
  editsDisabled = false,
  canSaveScores = true,
  targetOptions,
  isActive = true,
  onRemove,
}: {
  form: UseFormReturn<AnnotateFormSchemaType>;
  actions: AnnotationFormActions;
  index: number;
  fieldKey: string;
  target: PreparedAnnotationTarget;
  config: ScoreConfigDomain;
  showTarget: boolean;
  formRootRef: React.RefObject<HTMLDivElement | null>;
  commentSaving: boolean;
  /** Saved scores in this project are immutable; new scores stay editable. */
  editsDisabled?: boolean;
  canSaveScores?: boolean;
  targetOptions: { target: PreparedAnnotationTarget; hasField: boolean }[];
  isActive?: boolean;
  onRemove: () => void;
}) {
  const [commentOpen, setCommentOpen] = useState(false);
  // A field update remounts this row. Read the unsaved comment back so a
  // failed flush does not leave the box empty.
  const [commentDraft, setCommentDraft] = useState<string | null>(() =>
    actions.getCommentDraft(fieldKey),
  );
  const score = useWatch({ control: form.control, name: `scoreData.${index}` });
  const fieldState = useFormState({
    control: form.control,
    name: `scoreData.${index}`,
  });
  const saving = useStore(actions.saveStore, (state) => state.pending > 0);
  const fieldSaving = useStore(
    actions.saveStore,
    (state) => state.pending > 0 && actions.isSaving(fieldKey),
  );
  const categories = enrichCategoryOptionsWithStaleScoreValue(
    config.categories ?? [],
    score.stringValue,
  );
  const rowRef = useRef<HTMLDivElement | null>(null);
  const deferredInput = useRef<HTMLInputElement | HTMLTextAreaElement | null>(
    null,
  );
  const [scoreActionsOpen, setScoreActionsOpen] = useState(false);
  const [activeScoreActionId, setActiveScoreActionId] = useState<string | null>(
    null,
  );
  const locked = editsDisabled && !isScoreUnsaved(score.id);
  const controlDisabled = config.isArchived || locked || !canSaveScores;
  const isReadOnlyText =
    isTextDataType(score.dataType) &&
    !canSaveScores &&
    Boolean(score.stringValue);
  const hasScoreValue = Boolean(
    score.id || isPresent(score.value) || score.stringValue || score.comment,
  );
  const invalid =
    form.getFieldState(`scoreData.${index}.value`, fieldState).invalid ||
    form.getFieldState(`scoreData.${index}.stringValue`, fieldState).invalid;
  const canRemove =
    target.configControl.allowManualSelection &&
    !config.isArchived &&
    !hasScoreValue &&
    !invalid;
  const isMovingToScoreActions = (
    event: React.FocusEvent<HTMLInputElement | HTMLTextAreaElement>,
  ) => {
    const next = event.relatedTarget;
    const row = rowRef.current;
    const ownActions =
      row &&
      ((next instanceof HTMLElement &&
        row.contains(next) &&
        next.closest("[data-score-actions]")) ||
        row.querySelector('[data-score-actions][aria-expanded="true"]'));
    if (!ownActions) return false;
    deferredInput.current = event.currentTarget;
    return true;
  };
  const commitDeferredScore = () => {
    const input = deferredInput.current;
    deferredInput.current = null;
    if (!canSaveScores) return;
    if (input instanceof HTMLInputElement)
      actions.saveNumeric(fieldKey, target, input);
    else if (input) actions.saveText(fieldKey, target);
  };

  const selectScoreAction = (action: () => string | void) => () => {
    const nextFocus = action() ?? fieldKey;
    commitDeferredScore();
    if (!isActive) return;
    requestAnimationFrame(() => {
      const root = formRootRef.current;
      const nextRow = root?.querySelector<HTMLElement>(
        `[data-score-row="${actions.indexOf(nextFocus)}"]`,
      );
      (
        nextRow ?? root?.querySelector<HTMLElement>("[data-add-score]")
      )?.focus();
    });
  };

  const moveTargetItems: DropdownMenuItemDefinition[] = [];
  const addTargetItems: DropdownMenuItemDefinition[] = [];
  for (const { target: destination, hasField } of targetOptions) {
    const targetLabel = destination.label.toLowerCase();
    const alreadySelected = hasField ? " (already selected)" : "";
    const targetDisabled = (() => {
      if (!canSaveScores) return { reason: NO_SCORE_PERMISSION_LABEL };
      if (hasField) return { reason: "This target is already selected." };
      if (config.isArchived) {
        return { reason: "This score configuration is archived." };
      }
      return undefined;
    })();
    if (!score.id) {
      moveTargetItems.push({
        type: "item",
        id: `move-${destination.key}`,
        title: `Score ${targetLabel} instead${alreadySelected}`,
        disabled:
          targetDisabled ??
          (saving || invalid
            ? { reason: "The score is saving or has an invalid value." }
            : undefined),
        onClick: selectScoreAction(() => {
          const input = deferredInput.current;
          deferredInput.current = null;
          const nextKey = actions.changeDraftTarget(fieldKey, destination);
          if (!nextKey) deferredInput.current = input;
          return nextKey;
        }),
      });
    }
    addTargetItems.push({
      type: "item",
      id: `add-${destination.key}`,
      title: `Also score ${targetLabel}${alreadySelected}`,
      disabled: targetDisabled,
      onClick: selectScoreAction(() => {
        commitDeferredScore();
        return actions.addDraftTarget(fieldKey, destination);
      }),
    });
  }
  const items = [...moveTargetItems, ...addTargetItems];
  if (items.length > 0 && (hasScoreValue || invalid || canRemove)) {
    items.push({ type: "separator", id: "score-actions-separator" });
  }
  if (canRemove) {
    items.push({
      type: "item",
      id: "remove",
      title: "Remove score",
      disabled: fieldSaving ? { reason: "The score is saving." } : undefined,
      onClick: selectScoreAction(() => {
        deferredInput.current = null;
        onRemove();
      }),
    });
  }
  if (hasScoreValue || invalid) {
    const clearDisabled = (() => {
      if (!canSaveScores) return { reason: NO_SCORE_PERMISSION_LABEL };
      if (saving) return { reason: "A score is saving." };
      return undefined;
    })();
    items.push({
      type: "item",
      id: "clear",
      title: "Clear score",
      disabled: clearDisabled,
      onClick: selectScoreAction(() => {
        deferredInput.current = null;
        if (!canSaveScores) return;
        actions.clear(fieldKey, target);
      }),
    });
  }

  const scoreControl = (
    <div data-score-control className="w-full">
      {isTextDataType(score.dataType) ? (
        <FormField
          control={form.control}
          name={`scoreData.${index}.stringValue`}
          render={({ field }) => (
            <FormItem>
              <FormControl>
                <Textarea
                  {...field}
                  value={field.value ?? ""}
                  maxLength={TEXT_SCORE_MAX_LENGTH}
                  className={cn(
                    "text-xs",
                    isReadOnlyText && "bg-muted/50 cursor-default opacity-80",
                  )}
                  disabled={controlDisabled && !isReadOnlyText}
                  readOnly={isReadOnlyText}
                  placeholder="Enter free form text..."
                  onBlur={(event) => {
                    field.onBlur();
                    if (!controlDisabled && !isMovingToScoreActions(event))
                      actions.saveText(fieldKey, target);
                  }}
                />
              </FormControl>
              <FormMessage className="text-xs" />
            </FormItem>
          )}
        />
      ) : null}
      {isNumericDataType(score.dataType) ? (
        <FormField
          control={form.control}
          name={`scoreData.${index}.value`}
          render={({ field }) => (
            <FormItem className="space-y-1.5">
              <FormControl>
                <Input
                  {...field}
                  value={field.value ?? ""}
                  onChange={(event) => {
                    const value = event.currentTarget.valueAsNumber;
                    field.onChange(Number.isFinite(value) ? value : null);
                  }}
                  onInput={(event) =>
                    actions.validateNumericInput(
                      fieldKey,
                      target,
                      event.currentTarget,
                    )
                  }
                  type="number"
                  placeholder={formatScoreRange(
                    config.minValue,
                    config.maxValue,
                  )}
                  // Mirror the config range as native
                  // constraints so out-of-range values are
                  // catchable via the ⌘/Ctrl+Enter complete
                  // gate's rangeOverflow/Underflow check, on
                  // top of the existing onBlur JS validation.
                  // `step="any"` keeps decimals valid (config
                  // validation is range-only, not integer).
                  min={config.minValue ?? undefined}
                  max={config.maxValue ?? undefined}
                  step="any"
                  className="aria-invalid:border-destructive aria-invalid:focus:border-destructive aria-invalid:focus:ring-destructive/40 text-xs"
                  disabled={controlDisabled}
                  onBlur={(event) => {
                    field.onBlur();
                    if (!controlDisabled && !isMovingToScoreActions(event))
                      actions.saveNumeric(
                        fieldKey,
                        target,
                        event.currentTarget,
                      );
                  }}
                />
              </FormControl>
              <FormMessage className="text-xs leading-snug font-normal" />
            </FormItem>
          )}
        />
      ) : null}
      {!isTextDataType(score.dataType) && !isNumericDataType(score.dataType) ? (
        <FormField
          control={form.control}
          name={`scoreData.${index}.stringValue`}
          render={({ field }) => (
            <FormItem>
              <FormControl>
                <CategoricalScoreInput
                  isActive={isActive}
                  projectId={target.scoreMetadata.projectId}
                  config={config}
                  categories={categories}
                  value={field.value ?? ""}
                  disabled={controlDisabled}
                  analyticsData={{
                    ...target.analyticsData,
                    targetType: getAnnotationTargetType(target.scoreTarget),
                  }}
                  onValueChange={(value, numericValue) => {
                    if (controlDisabled) return;
                    actions.saveCategory(fieldKey, target, value, numericValue);
                  }}
                />
              </FormControl>
              <FormMessage className="text-xs" />
            </FormItem>
          )}
        />
      ) : null}
    </div>
  );

  const renderedScoreControl = (() => {
    if (canSaveScores) return scoreControl;
    if (isReadOnlyText) {
      return (
        <Tooltip label={NO_SCORE_PERMISSION_LABEL}>
          {({ getTriggerProps }) => (
            <div {...getTriggerProps()} className="w-full">
              {scoreControl}
            </div>
          )}
        </Tooltip>
      );
    }
    return (
      <DisabledActionTooltip label={NO_SCORE_PERMISSION_LABEL} isFullWidth>
        {scoreControl}
      </DisabledActionTooltip>
    );
  })();

  return (
    <Form {...form} formState={fieldState}>
      <div
        ref={rowRef}
        data-score-row={index}
        // `tabIndex={-1}` makes the row programmatically focusable
        // so ↑/↓ can land on the row itself (navigate) without
        // entering its text field. The focused row highlights via
        // `:focus-within` (single source of truth = real focus;
        // `ring-inset` so the scroll container's overflow can't
        // clip it), and `group` shows the option badges only on it.
        tabIndex={-1}
        role="group"
        aria-label={showTarget ? `${score.name} (${target.label})` : score.name}
        className={cn(
          "group relative grid w-full grid-cols-1 items-start gap-2 rounded-md px-3 py-2 text-left transition-colors outline-none",
          "focus-within:ring-primary/30 focus-within:bg-accent/40 focus-within:ring-1 focus-within:ring-inset",
        )}
      >
        <div className="flex min-w-0 flex-col items-start gap-1 pr-8">
          <div className="flex max-w-full min-w-0 items-center gap-1">
            <span
              className={cn(
                "line-clamp-2 min-w-0 text-xs font-bold wrap-break-word",
                config.isArchived ? "text-foreground/40" : "",
              )}
              title={score.name}
            >
              {score.name}
            </span>
            {!isScoreUnsaved(score.id) &&
              ((!config.isArchived && canSaveScores) || score.comment) && (
                <Popover
                  open={isActive && commentOpen}
                  onOpenChange={setCommentOpen}
                >
                  <PopoverTrigger asChild>
                    <Button
                      variant="link"
                      type="button"
                      size="xs"
                      title="Add or view score comment"
                      // Center the comment icon vertically
                      // against the score label instead of stretching
                      // to the full (possibly multi-line) row height,
                      // and keep it hugging the label (shrink-0) rather
                      // than floating in the middle of the row.
                      className="flex h-auto shrink-0 items-center self-center px-0 pl-1"
                    >
                      {score.comment ? (
                        <MessageCircleMore size="sm" />
                      ) : (
                        <MessageCircle size="sm" />
                      )}
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent
                    className="ph-no-capture"
                    onCloseAutoFocus={(event) => {
                      if (!isActive) event.preventDefault();
                    }}
                  >
                    <FormField
                      control={form.control}
                      name={`scoreData.${index}.comment`}
                      render={() => (
                        <FormItem className="space-y-4">
                          <FormControl>
                            <CommentField
                              savedComment={score.comment ?? null}
                              localValue={commentDraft ?? score.comment ?? ""}
                              onValueChange={(value) => {
                                setCommentDraft(value);
                                actions.setCommentDraft(fieldKey, value);
                              }}
                              disabled={config.isArchived || locked}
                              readOnly={
                                !canSaveScores && !config.isArchived && !locked
                              }
                              loading={commentSaving}
                              onSave={(newComment) => {
                                if (!canSaveScores) return;
                                const trimmed = newComment?.trim();
                                actions.saveComment(
                                  fieldKey,
                                  target,
                                  trimmed || null,
                                );
                              }}
                            />
                          </FormControl>
                          <FormMessage className="text-xs" />
                        </FormItem>
                      )}
                    />
                  </PopoverContent>
                </Popover>
              )}
          </div>
          {showTarget ? <Badge color="outline" text={target.label} /> : null}
        </div>
        {config.description?.trim() && (
          <div className="min-w-0">
            <ScoreConfigDescription
              key={config.id}
              configId={config.id}
              name={config.name}
              description={config.description}
            />
          </div>
        )}
        <div className="min-w-0">
          {/* data-score-control wraps only the value control so
                              keyboard 1-9 scoring targets it, not the in-row
                              comment or score actions. */}
          {renderedScoreControl}
          {locked ? (
            <p className="text-muted-foreground mt-1 text-xs">
              Saved scores cannot be edited in this project.
            </p>
          ) : null}
          {hasScoreValue || invalid || canRemove || targetOptions.length > 0 ? (
            <ControlledDropdownMenu
              ariaLabel="Score actions"
              placement="bottom-end"
              open={isActive && scoreActionsOpen}
              onOpenChange={setScoreActionsOpen}
              activeItemId={activeScoreActionId}
              onActiveItemChange={setActiveScoreActionId}
              title={
                targetOptions.length > 0
                  ? `Applies to: ${target.label}`
                  : undefined
              }
              description={
                targetOptions.length > 0 && score.id
                  ? `This score is saved on the ${target.label.toLowerCase()} and cannot be moved.`
                  : undefined
              }
              items={items}
            >
              {({ getTriggerProps }) => (
                <Button
                  {...getTriggerProps({
                    onBlur: (event) => {
                      if (
                        event.currentTarget.getAttribute("aria-expanded") !==
                        "true"
                      )
                        commitDeferredScore();
                    },
                  })}
                  variant="ghost"
                  type="button"
                  size="icon-xs"
                  data-score-actions
                  className="absolute top-2 right-2"
                  aria-label={`Score actions for ${score.name}${showTarget ? ` (${target.label})` : ""}`}
                  title="Score actions"
                >
                  <MoreHorizontal size="sm" color="default" />
                </Button>
              )}
            </ControlledDropdownMenu>
          ) : null}
        </div>
      </div>
    </Form>
  );
}
