/* eslint-disable no-nested-ternary, @repo/component-file-structure */
/* eslint-disable @repo/no-abstracted-overlay-trigger */
import React, { useEffect, useState, useRef } from "react";
import { Plus } from "@langfuse/icons";
import { DisabledActionTooltip } from "@/src/components/design-system/DisabledActionTooltip/DisabledActionTooltip";
import { FormError } from "@/src/components/design-system/FormError/FormError";
import { LabelList } from "@/src/components/design-system/LabelList/LabelList";
import { Button } from "@/src/components/ui/button";
import { Input } from "@/src/components/ui/input";
import {
  InputCommand,
  InputCommandGroup,
  InputCommandList,
  InputCommandSeparator,
} from "@/src/components/ui/input-command";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/src/components/ui/popover";
import { usePostHogClientCapture } from "@/src/features/posthog-analytics/usePostHogClientCapture";
import { pinLockedPromptLabels } from "@/src/features/prompts/fns/pinLockedPromptLabels";
import { usePromptVersionLabels } from "@/src/features/prompts/hooks/usePromptVersionLabels";
import {
  isReservedPromptLabel,
  toPromptLabelListItems,
} from "@/src/features/prompts/utils";
import useProjectIdFromURL from "@/src/hooks/useProjectIdFromURL";
import { cn } from "@/src/utils/tailwind";
import {
  PRODUCTION_LABEL,
  PromptLabelSchema,
  type Prompt,
} from "@langfuse/shared";
import { LabelCommandItem } from "./LabelCommandItem";

const NO_EDIT_ACCESS_TOOLTIP =
  "You don't have permission to edit prompt labels.";
const PROTECTED_LABEL_TOOLTIP =
  "Only project admins and owners can change protected labels.";

export function SetPromptVersionLabels({
  promptLabels,
  prompt,
  isOpen,
  setIsOpen,
}: {
  promptLabels: string[];
  prompt: Prompt;
  isOpen: boolean;
  setIsOpen: (isOpen: boolean) => void;
}) {
  const projectId = useProjectIdFromURL();
  const capture = usePostHogClientCapture();

  const {
    hasAccess,
    hasProtectedLabelAccess,
    usedLabels,
    protectedLabelSet,
    isLoadingProtectedLabels,
    protectedLabelsError,
    isPending,
    submitError,
    clearError,
    handlePopoverDismiss,
    saveLabels,
  } = usePromptVersionLabels({
    projectId,
    promptId: prompt.id,
    isOpen,
    onSaved: () => setIsOpen(false),
  });

  const [selectedLabels, setSelectedLabels] = useState<string[]>([]);
  const [createdLabels, setCreatedLabels] = useState<string[]>([]);
  const [searchValue, setSearchValue] = useState("");
  const customLabelScrollRef = useRef<HTMLDivElement | null>(null);
  const previousIsOpenRef = useRef(false);
  const previousPromptIdRef = useRef(prompt.id);

  useEffect(() => {
    const justOpened = isOpen && !previousIsOpenRef.current;
    const promptChangedWhileOpen =
      isOpen && previousPromptIdRef.current !== prompt.id;

    if (justOpened || promptChangedWhileOpen) {
      setSelectedLabels(prompt.labels);
      setCreatedLabels([]);
      setSearchValue("");
    }

    previousIsOpenRef.current = isOpen;
    previousPromptIdRef.current = prompt.id;
  }, [isOpen, prompt.id, prompt.labels]);

  const isLabelLocked = (label: string) =>
    !hasProtectedLabelAccess && protectedLabelSet.has(label);

  const isLabelEditingBlocked =
    isLoadingProtectedLabels || Boolean(protectedLabelsError);

  const effectiveSelectedLabels = pinLockedPromptLabels({
    currentLabels: prompt.labels,
    selectedLabels,
    protectedLabels: protectedLabelSet,
    hasProtectedLabelAccess,
  });

  const labelsChanged =
    JSON.stringify([...effectiveSelectedLabels].sort()) !==
    JSON.stringify([...prompt.labels].sort());

  const isPromotingToProduction =
    !prompt.labels.includes(PRODUCTION_LABEL) &&
    effectiveSelectedLabels.includes(PRODUCTION_LABEL);

  const isDemotingFromProduction =
    prompt.labels.includes(PRODUCTION_LABEL) &&
    !effectiveSelectedLabels.includes(PRODUCTION_LABEL);

  const handleSubmitLabels = () => {
    if (isLabelEditingBlocked) return;
    saveLabels(effectiveSelectedLabels);
  };

  const handleOnOpenChange = (open: boolean) => {
    if (!hasAccess) {
      handlePopoverDismiss();
      setIsOpen(false);
      return;
    }

    if (!open) {
      handlePopoverDismiss();
    } else {
      clearError();
    }
    setIsOpen(open);
  };

  // Derived label lists
  const labels = [
    ...new Set([...prompt.labels, ...usedLabels, ...createdLabels]),
  ];
  const customLabels = labels.filter((l) => !isReservedPromptLabel(l));
  const normalizedSearchValue = searchValue.toLowerCase().trim();
  const filteredCustomLabels = customLabels.filter((l) =>
    l.toLowerCase().includes(normalizedSearchValue),
  );
  const editableFilteredCustomLabels = filteredCustomLabels.filter(
    (l) => !isLabelLocked(l),
  );
  const editableFilteredCustomLabelSet = new Set(editableFilteredCustomLabels);
  const filteredUnselectedCount = editableFilteredCustomLabels.filter(
    (l) => !effectiveSelectedLabels.includes(l),
  ).length;
  const hasFilteredSelection = editableFilteredCustomLabels.some((l) =>
    effectiveSelectedLabels.includes(l),
  );

  // Validate new label creation from search input
  const trimmedSearch = searchValue.trim();
  const isNewLabelProtected = isLabelLocked(trimmedSearch);
  const isValidNewLabel =
    !isLabelEditingBlocked &&
    trimmedSearch.length > 0 &&
    !isReservedPromptLabel(trimmedSearch) &&
    !isNewLabelProtected &&
    PromptLabelSchema.safeParse(trimmedSearch).success &&
    !labels.includes(trimmedSearch);
  const noExactMatch =
    trimmedSearch.length > 0 && !labels.includes(trimmedSearch);

  const handleCreateLabel = () => {
    if (!isValidNewLabel) return;
    clearError();
    setCreatedLabels((prev) => [...prev, trimmedSearch]);
    setSelectedLabels((prev) => [...new Set([...prev, trimmedSearch])]);
    capture("prompt_detail:add_label_submit");
    setSearchValue("");
    setTimeout(
      () =>
        customLabelScrollRef.current?.scrollTo({
          top: customLabelScrollRef.current?.scrollHeight,
          behavior: "smooth",
        }),
      0,
    );
  };

  const productionLocked = isLabelLocked(PRODUCTION_LABEL);
  const createLabelButton = (
    <button
      type="button"
      className={cn(
        "text-muted-foreground flex w-full items-center px-2 py-1.5 text-left text-sm",
        isValidNewLabel
          ? "hover:bg-accent hover:text-accent-foreground cursor-pointer"
          : "cursor-default opacity-50",
      )}
      disabled={!isValidNewLabel}
      onClick={handleCreateLabel}
    >
      <span className="truncate" title={`Create a new label: ${trimmedSearch}`}>
        Create a new label:{" "}
        <strong className="text-foreground">{trimmedSearch}</strong>
      </span>
    </button>
  );

  return (
    <Popover
      open={hasAccess && isOpen}
      onOpenChange={handleOnOpenChange}
      modal={false}
    >
      {/* Inline: labels wrap one by one inside the host's row. */}
      <div className="contents">
        {promptLabels.length > 0 && (
          <LabelList
            labels={toPromptLabelListItems(promptLabels)}
            layout="inline"
            maxVisible={8}
          />
        )}
        {hasAccess ? (
          <PopoverTrigger asChild>
            <Button variant="ghost" size="sm" className="gap-1">
              <Plus size="sm" color="default" aria-hidden />
              Add label
            </Button>
          </PopoverTrigger>
        ) : (
          <DisabledActionTooltip label={NO_EDIT_ACCESS_TOOLTIP}>
            <Button variant="ghost" size="sm" disabled className="gap-1">
              <Plus size="sm" color="default" aria-hidden />
              Add label
            </Button>
          </DisabledActionTooltip>
        )}
      </div>
      <PopoverContent
        className="max-w-[90vw] sm:max-w-md"
        align="start"
        side="bottom"
        sideOffset={5}
      >
        <div
          onClick={(event) => event.stopPropagation()}
          className="flex flex-col"
        >
          <h2 className="mb-3 font-bold">Prompt labels</h2>
          <h2 className="mb-3 text-xs">
            Use labels to fetch prompts via SDKs. The{" "}
            <strong>production</strong> labeled prompt will be served by
            default.
          </h2>
          <InputCommand className="mx-0 my-3 px-0">
            <InputCommandList className="max-h-full overflow-hidden">
              <InputCommandSeparator />
              <InputCommandGroup heading="Promote to production?">
                <LabelCommandItem
                  selectedLabels={effectiveSelectedLabels}
                  setSelectedLabels={setSelectedLabels}
                  label={PRODUCTION_LABEL}
                  disabled={productionLocked || isLabelEditingBlocked}
                  disabledReason={
                    productionLocked ? PROTECTED_LABEL_TOOLTIP : undefined
                  }
                  onBeforeChange={clearError}
                />
              </InputCommandGroup>
              <InputCommandSeparator />
              <InputCommandGroup heading="Custom labels">
                {/* Search + create input */}
                <div className="px-2 pt-1 pb-2">
                  <Input
                    placeholder="Search or create label…"
                    value={searchValue}
                    onChange={(e) => setSearchValue(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") handleCreateLabel();
                    }}
                    className="h-7 text-sm"
                  />
                </div>

                {/* Select all N / Clear links */}
                {customLabels.length > 0 && (
                  <div className="flex items-center gap-3 px-2 pb-1">
                    <button
                      type="button"
                      className={cn(
                        "text-primary text-xs underline-offset-2 hover:underline",
                        (filteredUnselectedCount === 0 ||
                          isLabelEditingBlocked) &&
                          "text-muted-foreground cursor-default no-underline opacity-50",
                      )}
                      disabled={
                        filteredUnselectedCount === 0 || isLabelEditingBlocked
                      }
                      onClick={() => {
                        clearError();
                        setSelectedLabels((prev) => [
                          ...new Set([
                            ...prev,
                            ...editableFilteredCustomLabels,
                          ]),
                        ]);
                      }}
                    >
                      {filteredUnselectedCount > 0
                        ? `Select all ${filteredUnselectedCount}`
                        : "Select all"}
                    </button>
                    <span className="text-muted-foreground text-xs">·</span>
                    <button
                      type="button"
                      className={cn(
                        "text-primary text-xs underline-offset-2 hover:underline",
                        (!hasFilteredSelection || isLabelEditingBlocked) &&
                          "text-muted-foreground cursor-default no-underline opacity-50",
                      )}
                      disabled={!hasFilteredSelection || isLabelEditingBlocked}
                      onClick={() => {
                        clearError();
                        setSelectedLabels((prev) =>
                          prev.filter(
                            (l) =>
                              isReservedPromptLabel(l) ||
                              !editableFilteredCustomLabelSet.has(l),
                          ),
                        );
                      }}
                    >
                      Clear
                    </button>
                  </div>
                )}

                {/* Filtered label list */}
                <div
                  className="max-h-[240px] overflow-x-hidden overflow-y-auto"
                  ref={customLabelScrollRef}
                >
                  {filteredCustomLabels.map((label) => {
                    const locked = isLabelLocked(label);
                    return (
                      <LabelCommandItem
                        key={label}
                        selectedLabels={effectiveSelectedLabels}
                        setSelectedLabels={setSelectedLabels}
                        label={label}
                        disabled={locked || isLabelEditingBlocked}
                        disabledReason={
                          locked ? PROTECTED_LABEL_TOOLTIP : undefined
                        }
                        onBeforeChange={clearError}
                      />
                    );
                  })}

                  {/* Create new label option */}
                  {noExactMatch &&
                    (isNewLabelProtected ? (
                      <DisabledActionTooltip
                        isFullWidth
                        label={PROTECTED_LABEL_TOOLTIP}
                      >
                        {createLabelButton}
                      </DisabledActionTooltip>
                    ) : (
                      createLabelButton
                    ))}
                </div>
              </InputCommandGroup>
            </InputCommandList>
          </InputCommand>
          <div className="flex flex-col gap-2">
            <FormError message={protectedLabelsError ?? submitError} announce />
            <Button
              type="button"
              variant={
                isPromotingToProduction || isDemotingFromProduction
                  ? "destructive"
                  : "default"
              }
              loading={isPending}
              disabled={!labelsChanged || isLabelEditingBlocked}
              className="w-full"
              onClick={handleSubmitLabels}
            >
              {isPromotingToProduction
                ? "Save and promote to production"
                : isDemotingFromProduction
                  ? "Save and remove from production"
                  : "Save"}
            </Button>
          </div>
        </div>
      </PopoverContent>
    </Popover>
  );
}
