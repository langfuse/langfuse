/* eslint-disable @repo/component-file-structure */
import { useEffect, useId, useMemo, useRef, useState } from "react";
import {
  Check,
  CircleCheckIcon,
  CircleIcon,
  Plus,
  TagIcon,
  X,
} from "@langfuse/icons";
import { PromptLabelSchema, SKILL_LATEST_LABEL } from "@langfuse/shared";
import { toPromptLabelListItems } from "@/src/features/prompts/utils";
import { commitsImeComposition } from "@/src/utils/commitsImeComposition.pure";
import { LabelList } from "@/src/components/design-system/LabelList/LabelList";
import { Badge, BadgeShell } from "@/src/components/design-system/Badge/Badge";
import { FormError } from "@/src/components/design-system/FormError/FormError";
import { Button } from "@/src/components/ui/button";
import { Input } from "@/src/components/ui/input";
import { PopoverController } from "@/src/components/ui/popover";
import { cn } from "@/src/utils/tailwind";

/** @internal */
export const SAVED_CONFIRMATION_MS = 800;

export function SkillLabelsSelect({
  value,
  options,
  disabled,
  isSaving,
  showOnlyOnHover,
  onSave,
}: {
  value: string[];
  options: string[];
  disabled: boolean;
  isSaving: boolean;
  showOnlyOnHover: boolean;
  onSave: (value: string[]) => Promise<boolean>;
}) {
  const [search, setSearch] = useState("");
  const editableLabels = value.filter((label) => label !== SKILL_LATEST_LABEL);
  const [pendingLabels, setPendingLabels] = useState(editableLabels);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isSaved, setIsSaved] = useState(false);
  const savedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const listId = useId();
  const isBusy = isSaving || isSubmitting;

  const clearSavedTimer = () => {
    if (savedTimerRef.current !== null) {
      clearTimeout(savedTimerRef.current);
      savedTimerRef.current = null;
    }
  };

  useEffect(() => clearSavedTimer, []);

  const normalizedSearch = search.trim();
  const labels = [...new Set([...options, ...value, ...pendingLabels])]
    .filter((label) => label !== SKILL_LATEST_LABEL)
    .toSorted((left, right) => left.localeCompare(right));
  const customLabels = labels.filter((label) => label !== "production");
  const visibleLabels = customLabels.filter((label) =>
    label.toLowerCase().includes(normalizedSearch.toLowerCase()),
  );
  const canCreate =
    normalizedSearch.length > 0 &&
    normalizedSearch !== SKILL_LATEST_LABEL &&
    !labels.includes(normalizedSearch) &&
    PromptLabelSchema.safeParse(normalizedSearch).success;
  const labelsChanged =
    JSON.stringify([...pendingLabels].sort()) !==
    JSON.stringify([...editableLabels].sort());
  const isPromotingToProduction =
    !value.includes("production") && pendingLabels.includes("production");
  const isDemotingFromProduction =
    value.includes("production") && !pendingLabels.includes("production");
  const saveButtonCopy = useMemo(() => {
    if (isSaved) return "Saved";
    if (isPromotingToProduction) return "Save and promote to production";
    if (isDemotingFromProduction) return "Save and remove from production";
    return "Save labels";
  }, [isSaved, isPromotingToProduction, isDemotingFromProduction]);

  const toggleLabel = (label: string) => {
    if (isBusy) return;
    clearSavedTimer();
    setIsSaved(false);
    setSaveError(null);
    setPendingLabels(
      pendingLabels.includes(label)
        ? pendingLabels.filter((selected) => selected !== label)
        : [...pendingLabels, label],
    );
  };

  const createLabel = () => {
    if (isBusy || !canCreate) return;
    clearSavedTimer();
    setIsSaved(false);
    setSaveError(null);
    setPendingLabels([...pendingLabels, normalizedSearch]);
    setSearch("");
  };

  const handleSearchChange = (nextSearch: string) => {
    if (isBusy) return;
    clearSavedTimer();
    setIsSaved(false);
    setSearch(nextSearch);
  };

  const handleOpenChange = (nextOpen: boolean) => {
    clearSavedTimer();
    setIsSaved(false);
    setSaveError(null);
    if (nextOpen) {
      setPendingLabels(editableLabels);
      setSearch("");
    }
  };

  const saveLabels = async (closePopover: () => void) => {
    if (isBusy) return;
    clearSavedTimer();
    setIsSaved(false);
    setSaveError(null);
    setIsSubmitting(true);
    try {
      const saved = await onSave(pendingLabels);
      if (!saved) return;
      setIsSaved(true);
      savedTimerRef.current = setTimeout(() => {
        savedTimerRef.current = null;
        setIsSaved(false);
        closePopover();
      }, SAVED_CONFIRMATION_MS);
    } catch (error) {
      setSaveError(
        error instanceof Error && error.message
          ? error.message
          : "Couldn't update the labels. Try again.",
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <PopoverController
      align="start"
      contentClassName="ph-no-capture w-80 p-3"
      disabled={disabled}
      modal={false}
      onBeforeClose={() => !isBusy}
      onOpenChange={handleOpenChange}
      renderContent={({ closePopover }) => (
        <>
          <h2 className="mb-1 font-bold">Skill labels</h2>
          <p className="text-muted-foreground mb-3 text-xs">
            Use labels to identify deployment targets for this version.
          </p>
          <div className="border-y py-2">
            <p className="text-muted-foreground mb-1 px-2 text-xs font-bold">
              Promote to production?
            </p>
            <SelectionRow
              value="production"
              selected={pendingLabels.includes("production")}
              disabled={isBusy}
              onSelect={() => toggleLabel("production")}
            />
          </div>
          <div className="pt-2">
            <p className="text-muted-foreground mb-2 px-2 text-xs font-bold">
              Custom labels
            </p>
            <Input
              value={search}
              disabled={isBusy}
              onChange={(event) => handleSearchChange(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && canCreate) {
                  event.preventDefault();
                  createLabel();
                }
              }}
              placeholder="Search or create label…"
              className="mb-2 h-7"
            />
            <div id={listId} className="max-h-52 overflow-y-auto">
              {visibleLabels.map((label) => (
                <SelectionRow
                  key={label}
                  value={label}
                  selected={pendingLabels.includes(label)}
                  disabled={isBusy}
                  onSelect={() => toggleLabel(label)}
                />
              ))}
              {canCreate ? (
                <CreateRow
                  value={normalizedSearch}
                  disabled={isBusy}
                  onCreate={createLabel}
                />
              ) : null}
              {visibleLabels.length === 0 && !canCreate ? (
                <EmptyOptions copy="No matching labels" />
              ) : null}
            </div>
          </div>
          <div className="mt-3 flex flex-col gap-2">
            <FormError message={saveError} announce />
            <Button
              type="button"
              variant={
                !isSaved &&
                (isPromotingToProduction || isDemotingFromProduction)
                  ? "destructive"
                  : "default"
              }
              loading={isBusy}
              disabled={isBusy || isSaved || !labelsChanged}
              className="w-full"
              onClick={() => {
                saveLabels(closePopover);
              }}
            >
              {isSaved ? (
                <Check size="base" __rawClassName="mr-1.5" aria-hidden />
              ) : null}
              {saveButtonCopy}
            </Button>
          </div>
        </>
      )}
    >
      {({ Trigger, isOpen }) => (
        <Trigger asChild>
          <div
            role="combobox"
            aria-label="Labels"
            aria-controls={listId}
            aria-expanded={isOpen}
            aria-disabled={disabled}
            tabIndex={0}
            className={cn(
              "flex min-h-8 w-fit max-w-full flex-wrap items-center gap-1",
              disabled ? "cursor-not-allowed opacity-50" : "cursor-pointer",
            )}
          >
            <LabelList labels={toPromptLabelListItems(value)} maxVisible={5} />
            <Button
              type="button"
              variant="outline"
              size="icon"
              title="Add skill label"
              disabled={disabled}
              className={cn(
                "bg-muted-gray text-primary h-6 w-6",
                showOnlyOnHover &&
                  !isOpen &&
                  "opacity-0 group-focus-within/skill-version:opacity-100 group-hover/skill-version:opacity-100 [@media(hover:none)]:opacity-100",
              )}
            >
              <Plus size="base" color="default" />
            </Button>
          </div>
        </Trigger>
      )}
    </PopoverController>
  );
}

export function SkillTagsSelect({
  value,
  options,
  disabled,
  isSaving,
  onSave,
}: {
  value: string[];
  options: string[];
  disabled: boolean;
  isSaving: boolean;
  onSave: (value: string[]) => Promise<boolean>;
}) {
  const [search, setSearch] = useState("");
  const [pendingTags, setPendingTags] = useState(value);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isSaved, setIsSaved] = useState(false);
  const savedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const listId = useId();
  const isBusy = isSaving || isSubmitting;

  const clearSavedTimer = () => {
    if (savedTimerRef.current !== null) {
      clearTimeout(savedTimerRef.current);
      savedTimerRef.current = null;
    }
  };

  useEffect(() => clearSavedTimer, []);

  const normalizedSearch = search.trim();
  const tags = [...new Set([...options, ...value, ...pendingTags])].toSorted(
    (left, right) => left.localeCompare(right),
  );
  const visibleTags = tags.filter(
    (tag) =>
      !pendingTags.includes(tag) &&
      tag.toLowerCase().includes(normalizedSearch.toLowerCase()),
  );
  const canCreate =
    normalizedSearch.length > 0 &&
    normalizedSearch.length <= 100 &&
    !tags.some((tag) => tag.toLowerCase() === normalizedSearch.toLowerCase());
  const tagsChanged =
    JSON.stringify([...pendingTags].sort()) !==
    JSON.stringify([...value].sort());

  const updatePendingTags = (next: string[]) => {
    if (isBusy) return;
    clearSavedTimer();
    setIsSaved(false);
    setSaveError(null);
    setPendingTags(next);
  };

  const createTag = () => {
    if (isBusy || !canCreate) return;
    updatePendingTags([...pendingTags, normalizedSearch]);
    setSearch("");
  };

  const handleSearchChange = (nextSearch: string) => {
    if (isBusy) return;
    clearSavedTimer();
    setIsSaved(false);
    setSearch(nextSearch);
  };

  const handleOpenChange = (nextOpen: boolean) => {
    clearSavedTimer();
    setIsSaved(false);
    setSaveError(null);
    if (nextOpen) {
      setPendingTags(value);
      setSearch("");
    }
  };

  const saveTags = async (closePopover: () => void) => {
    if (isBusy) return;
    clearSavedTimer();
    setIsSaved(false);
    setSaveError(null);
    setIsSubmitting(true);
    try {
      const saved = await onSave(pendingTags);
      if (!saved) return;
      setIsSaved(true);
      savedTimerRef.current = setTimeout(() => {
        savedTimerRef.current = null;
        setIsSaved(false);
        closePopover();
      }, SAVED_CONFIRMATION_MS);
    } catch (error) {
      setSaveError(
        error instanceof Error && error.message
          ? error.message
          : "Couldn't update the tags. Try again.",
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <PopoverController
      align="start"
      contentClassName="ph-no-capture w-72 p-3"
      disabled={disabled}
      modal={false}
      onBeforeClose={() => !isBusy}
      onOpenChange={handleOpenChange}
      renderContent={({ closePopover }) => (
        <>
          <h2 className="mb-2 font-bold">Skill tags</h2>
          <div className="mb-2 flex flex-wrap items-center gap-1 rounded-lg border px-2 py-1">
            {pendingTags.map((tag) => (
              <Button
                key={tag}
                type="button"
                variant="tertiary"
                size="icon-sm"
                disabled={isBusy}
                onClick={() =>
                  updatePendingTags(
                    pendingTags.filter((selected) => selected !== tag),
                  )
                }
              >
                {tag}
                <X size="base" __rawClassName="ml-1" />
              </Button>
            ))}
            <Input
              value={search}
              disabled={isBusy}
              onChange={(event) => handleSearchChange(event.target.value)}
              onKeyDown={(event) => {
                if (commitsImeComposition(event.nativeEvent)) return;
                if (event.key === "Enter" && canCreate) {
                  event.preventDefault();
                  createTag();
                }
              }}
              placeholder="Search or create tag…"
              className="h-7 min-w-36 flex-1 border-0 px-1 shadow-none focus-visible:ring-0"
            />
          </div>
          <div id={listId} className="max-h-52 overflow-y-auto">
            {visibleTags.map((tag) => (
              <Button
                key={tag}
                type="button"
                variant="ghost"
                disabled={isBusy}
                className="w-full justify-start px-2 font-normal"
                onClick={() => updatePendingTags([...pendingTags, tag])}
              >
                <Plus size="base" color="default" __rawClassName="mr-2" />
                {tag}
              </Button>
            ))}
            {canCreate ? (
              <CreateRow
                value={normalizedSearch}
                disabled={isBusy}
                onCreate={createTag}
              />
            ) : null}
            {visibleTags.length === 0 && !canCreate ? (
              <EmptyOptions copy="No available tags" />
            ) : null}
          </div>
          <div className="mt-3 flex flex-col gap-2">
            <FormError message={saveError} announce />
            <Button
              type="button"
              loading={isBusy}
              disabled={isBusy || isSaved || !tagsChanged}
              className="w-full"
              onClick={() => {
                saveTags(closePopover);
              }}
            >
              {isSaved ? (
                <Check size="base" __rawClassName="mr-1.5" aria-hidden />
              ) : null}
              {isSaved ? "Saved" : "Save tags"}
            </Button>
          </div>
        </>
      )}
    >
      {({ Trigger, isOpen }) => (
        <Trigger asChild>
          <div
            role="combobox"
            aria-label="Tags"
            aria-controls={listId}
            aria-expanded={isOpen}
            aria-disabled={disabled}
            tabIndex={0}
            className={cn(
              "flex min-h-8 w-fit max-w-full flex-wrap items-center gap-1",
              disabled ? "cursor-not-allowed opacity-50" : "cursor-pointer",
            )}
          >
            {value.map((tag) => (
              <span key={tag} className="inline-flex max-w-36">
                <Badge
                  color="filled"
                  size="lg"
                  leadingIcon={TagIcon}
                  text={tag}
                />
              </span>
            ))}
            <BadgeShell color="filled" size="lg">
              <TagIcon size="sm" />
            </BadgeShell>
          </div>
        </Trigger>
      )}
    </PopoverController>
  );
}

function SelectionRow({
  value,
  selected,
  disabled,
  onSelect,
}: {
  value: string;
  selected: boolean;
  disabled?: boolean;
  onSelect: () => void;
}) {
  return (
    <Button
      type="button"
      variant="ghost"
      disabled={disabled}
      className={cn(
        "w-full justify-start px-2 py-1 text-sm",
        selected && "font-bold",
      )}
      onClick={onSelect}
    >
      {selected ? (
        <CircleCheckIcon size="base" color="default" __rawClassName="mr-2" />
      ) : (
        <CircleIcon
          size="base"
          color="default"
          __rawClassName="mr-2 opacity-20"
        />
      )}
      {value}
    </Button>
  );
}

function CreateRow({
  value,
  disabled,
  onCreate,
}: {
  value: string;
  disabled?: boolean;
  onCreate: () => void;
}) {
  return (
    <Button
      type="button"
      variant="ghost"
      disabled={disabled}
      className="text-muted-foreground w-full justify-start px-2 font-normal"
      onClick={onCreate}
    >
      <Plus size="base" color="default" __rawClassName="mr-2" />
      Create new: “{value}”
    </Button>
  );
}

function EmptyOptions({ copy }: { copy: string }) {
  return (
    <div className="text-muted-foreground px-2 py-4 text-center text-sm">
      {copy}
    </div>
  );
}
