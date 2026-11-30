import { useId, useState } from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { Eye, EyeOff, Plus, X } from "@langfuse/icons";
import {
  topicFacetOutputDefinitionSchema,
  type TopicFacetClusteringMode,
  type TopicFacetOutputDefinition,
  type TopicRule,
} from "@langfuse/shared/topics";
import { Badge } from "@/src/components/design-system/Badge/Badge";
import { Button } from "@/src/components/design-system/Button/Button";
import { Checkbox } from "@/src/components/design-system/Checkbox/Checkbox";
import { Dialog } from "@/src/components/design-system/Dialog/Dialog";
import { IconButton } from "@/src/components/design-system/IconButton/IconButton";
import { Input } from "@/src/components/design-system/Input/Input";
import { RadioGroup } from "@/src/components/design-system/RadioGroup/RadioGroup";
import { Switch } from "@/src/components/design-system/Switch/Switch";
import { Textarea } from "@/src/components/ui/textarea";
import { cn } from "@/src/utils/tailwind";
import { api } from "@/src/utils/api";
import { topicLabelBadgeColor } from "./prepare-topic-display";
import { TopicsErrorMessage } from "./TopicsErrorMessage";

type CategoryDraft = {
  id: number;
  label: string;
  defaultHidden: boolean;
};

const MAX_CATEGORIES = 20;

const INITIAL_CATEGORIES: CategoryDraft[] = [
  { id: 1, label: "High", defaultHidden: false },
  { id: 2, label: "Medium", defaultHidden: false },
  { id: 3, label: "Low", defaultHidden: true },
];

type CreateTopicFacetDialogProps = {
  projectId: string;
  /** Optional active live map to offer adding the new facet to immediately. */
  activeRule?: TopicRule;
  onCreated?: (facetId: string) => void;
  closeDialog: () => void;
};

/** Creates a custom Topics facet with optional categorical labels and clustering mode. */
export function CreateTopicFacetDialog({
  projectId,
  activeRule,
  onCreated,
  closeDialog,
}: CreateTopicFacetDialogProps) {
  const categorizeSwitchId = useId();
  const addToRuleId = useId();
  const perLabelId = useId();
  const globalId = useId();

  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [prompt, setPrompt] = useState("");
  const [categorizeEnabled, setCategorizeEnabled] = useState(true);
  const [labelDescription, setLabelDescription] = useState("");
  const [categories, setCategories] =
    useState<CategoryDraft[]>(INITIAL_CATEGORIES);
  const [nextCategoryId, setNextCategoryId] = useState(
    INITIAL_CATEGORIES.length + 1,
  );
  const [newCategoryInput, setNewCategoryInput] = useState("");
  const [clusteringMode, setClusteringMode] =
    useState<TopicFacetClusteringMode>("per_label");
  const [addToRule, setAddToRule] = useState(Boolean(activeRule));
  const [validationError, setValidationError] = useState<string | null>(null);

  const utils = api.useUtils();
  const saveFacet = api.topics.saveFacet.useMutation();
  const saveRule = api.topics.saveRule.useMutation();

  const trimmedCategories = categories
    .map((item) => ({
      ...item,
      label: item.label.trim(),
    }))
    .filter((item) => item.label.length > 0);

  const duplicateLabels = (() => {
    const seen = new Set<string>();
    const duplicates = new Set<string>();
    for (const item of trimmedCategories) {
      const normalized = item.label.toLowerCase();
      if (seen.has(normalized)) duplicates.add(normalized);
      seen.add(normalized);
    }
    return duplicates;
  })();

  const updateCategoryLabel = (id: number, label: string) => {
    setValidationError(null);
    setCategories((prev) =>
      prev.map((item) => (item.id === id ? { ...item, label } : item)),
    );
  };

  const toggleDefaultHidden = (id: number) => {
    setValidationError(null);
    setCategories((prev) =>
      prev.map((item) =>
        item.id === id ? { ...item, defaultHidden: !item.defaultHidden } : item,
      ),
    );
  };

  const removeCategory = (id: number) => {
    setValidationError(null);
    setCategories((prev) =>
      prev.length <= 2 ? prev : prev.filter((item) => item.id !== id),
    );
  };

  const addCategory = (initialLabel = "") => {
    if (categories.length >= MAX_CATEGORIES) return;
    setValidationError(null);
    const label = initialLabel.trim();
    setCategories((prev) => [
      ...prev,
      { id: nextCategoryId, label, defaultHidden: false },
    ]);
    setNextCategoryId((prev) => prev + 1);
    setNewCategoryInput("");
  };

  const buildOutputDefinition = (): TopicFacetOutputDefinition | null => {
    if (!categorizeEnabled) return null;
    const categoryNames = trimmedCategories.map((item) => item.label);
    const defaultHidden = trimmedCategories
      .filter((item) => item.defaultHidden)
      .map((item) => item.label);
    return {
      labels: {
        ...(labelDescription.trim()
          ? { description: labelDescription.trim() }
          : {}),
        categories: categoryNames,
        shouldAllowMultipleMatches: false,
        defaultHidden,
      },
      clusteringMode,
    };
  };

  const canSubmit =
    name.trim().length > 0 &&
    prompt.trim().length >= 10 &&
    (!categorizeEnabled ||
      (trimmedCategories.length >= 2 && duplicateLabels.size === 0));

  async function handleSubmit() {
    setValidationError(null);
    const outputDefinition = buildOutputDefinition();
    if (outputDefinition) {
      const parsed =
        topicFacetOutputDefinitionSchema.safeParse(outputDefinition);
      if (!parsed.success) {
        setValidationError(
          parsed.error.issues[0]?.message ??
            "Check your category configuration.",
        );
        return;
      }
    }
    try {
      const created = await saveFacet.mutateAsync({
        projectId,
        name: name.trim(),
        description: description.trim(),
        prompt: prompt.trim(),
        outputDefinition,
      });
      const createdId = "id" in created ? created.id : created.facetId;
      if (activeRule && addToRule && !activeRule.facetIds.includes(createdId)) {
        await saveRule.mutateAsync({
          projectId,
          id: activeRule.id,
          name: activeRule.name,
          filter: activeRule.filter,
          facetIds: [...activeRule.facetIds, createdId],
          sampling: activeRule.sampling,
        });
      }
      await Promise.all([
        utils.topics.facets.invalidate({ projectId }),
        utils.topics.maps.invalidate({ projectId }),
        utils.topics.currentResults.invalidate({ projectId }),
      ]);
      onCreated?.(createdId);
      closeDialog();
    } catch {
      // Mutation error state displays below.
    }
  }

  const submitting = saveFacet.isPending || saveRule.isPending;
  const mutationError = (saveFacet.error ?? saveRule.error)?.message ?? null;
  const previewNames = trimmedCategories.map((item) => item.label);

  return (
    <Dialog
      title="New custom facet"
      size="md"
      actions={[
        {
          label: "Create facet",
          disabled: !canSubmit,
          loading: submitting,
          onClick: () => {
            handleSubmit().catch(() => undefined);
          },
        },
      ]}
    >
      <Dialog.Body separators="both">
        <div className="ph-no-capture flex flex-col gap-5">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <section className="flex flex-col gap-1.5">
              <label className="text-sm leading-none font-bold">Name</label>
              <Input
                aria-label="Facet name"
                placeholder="e.g. Escalation risk"
                value={name}
                maxLength={100}
                onChange={(event) => setName(event.target.value)}
              />
            </section>
            <section className="flex flex-col gap-1.5">
              <label className="text-sm leading-none font-bold">
                Description{" "}
                <span className="text-muted-foreground font-normal">
                  (optional)
                </span>
              </label>
              <Input
                aria-label="Facet description"
                placeholder="Short subtitle shown in map settings"
                value={description}
                maxLength={500}
                onChange={(event) => setDescription(event.target.value)}
              />
            </section>
          </div>

          <section className="flex flex-col gap-1.5">
            <div className="flex flex-col gap-0.5">
              <label className="text-sm leading-none font-bold">
                Summary instructions
              </label>
              <p className="text-muted-foreground text-xs">
                Tell the model what to describe for each trace. Keep summaries
                focused on patterns rather than user or account specifics.
              </p>
            </div>
            <Textarea
              aria-label="Summary instructions"
              rows={3}
              maxLength={4000}
              placeholder="Describe whether and why the user needed escalation or got blocked, focusing on the root cause."
              value={prompt}
              onChange={(event) => setPrompt(event.target.value)}
            />
          </section>

          <section className="flex flex-col gap-4 rounded-md border p-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex flex-col gap-1">
                <label
                  htmlFor={categorizeSwitchId}
                  className="text-sm leading-none font-bold"
                >
                  Categorize summaries
                </label>
                <p className="text-muted-foreground text-xs">
                  Assign one fixed category label per trace for filtering,
                  badges, and grouped clustering.
                </p>
              </div>
              <Switch
                id={categorizeSwitchId}
                checked={categorizeEnabled}
                onCheckedChange={(checked) => {
                  setValidationError(null);
                  setCategorizeEnabled(checked);
                }}
              />
            </div>

            {categorizeEnabled && (
              <div className="flex flex-col gap-4 border-t pt-4">
                <section className="flex flex-col gap-1.5">
                  <label className="text-xs font-bold">
                    Category guidance{" "}
                    <span className="text-muted-foreground font-normal">
                      (optional)
                    </span>
                  </label>
                  <Input
                    aria-label="Category guidance"
                    placeholder="e.g. Pick High when the user asked for a human or abandoned after repeated failures."
                    value={labelDescription}
                    maxLength={500}
                    onChange={(event) =>
                      setLabelDescription(event.target.value)
                    }
                  />
                </section>

                <section className="flex flex-col gap-2">
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="text-xs font-bold">
                      Categories{" "}
                      <span className="text-muted-foreground font-normal">
                        ({trimmedCategories.length}/{MAX_CATEGORIES})
                      </span>
                    </span>
                    <span className="text-muted-foreground text-xs">
                      Toggle eye to hide noisy labels by default
                    </span>
                  </div>

                  <div className="flex flex-col gap-2">
                    {categories.map((category, index) => {
                      const trimmed = category.label.trim();
                      const isDuplicate =
                        trimmed.length > 0 &&
                        duplicateLabels.has(trimmed.toLowerCase());
                      return (
                        <div
                          key={category.id}
                          className="flex items-center gap-2"
                        >
                          <div className="min-w-0 flex-1">
                            <Input
                              aria-label={`Category ${index + 1}`}
                              placeholder={`Category ${index + 1}`}
                              value={category.label}
                              maxLength={60}
                              onChange={(event) =>
                                updateCategoryLabel(
                                  category.id,
                                  event.target.value,
                                )
                              }
                            />
                            {isDuplicate && (
                              <p className="text-destructive mt-1 text-xs">
                                Category labels must be unique.
                              </p>
                            )}
                          </div>
                          <button
                            type="button"
                            aria-pressed={category.defaultHidden}
                            onClick={() => toggleDefaultHidden(category.id)}
                            title={
                              category.defaultHidden
                                ? "Hidden by default in Topics views (click to show by default)"
                                : "Visible by default (click to hide by default)"
                            }
                            className={cn(
                              "focus-visible:ring-ring inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-md border px-2.5 text-xs transition-colors focus-visible:ring-2 focus-visible:outline-hidden",
                              category.defaultHidden
                                ? "border-dashed bg-muted/40 text-muted-foreground"
                                : "border-border bg-background text-foreground hover:bg-accent",
                            )}
                          >
                            {category.defaultHidden ? (
                              <>
                                <EyeOff size="sm" aria-hidden />
                                <span>Hidden</span>
                              </>
                            ) : (
                              <>
                                <Eye size="sm" aria-hidden />
                                <span>Visible</span>
                              </>
                            )}
                          </button>
                          <IconButton
                            icon={X}
                            label={`Remove ${category.label || `category ${index + 1}`}`}
                            size="sm"
                            variant="ghost"
                            disabled={categories.length <= 2}
                            onClick={() => removeCategory(category.id)}
                          />
                        </div>
                      );
                    })}
                  </div>

                  {categories.length < MAX_CATEGORIES && (
                    <div className="flex items-center gap-2 pt-1">
                      <div className="min-w-0 flex-1">
                        <Input
                          aria-label="Add category"
                          placeholder="Add another category…"
                          value={newCategoryInput}
                          maxLength={60}
                          onChange={(event) =>
                            setNewCategoryInput(event.target.value)
                          }
                          onKeyDown={(event) => {
                            if (event.key === "Enter") {
                              event.preventDefault();
                              if (newCategoryInput.trim())
                                addCategory(newCategoryInput);
                            }
                          }}
                        />
                      </div>
                      <Button
                        text="Add category"
                        icon={Plus}
                        variant="secondary"
                        size="sm"
                        onClick={() => addCategory(newCategoryInput)}
                      />
                    </div>
                  )}

                  {previewNames.length > 0 && (
                    <div className="bg-muted/30 mt-1 flex flex-wrap items-center gap-1.5 rounded-md px-3 py-2 text-xs">
                      <span className="text-muted-foreground mr-1">
                        Preview:
                      </span>
                      {trimmedCategories.map((item) => (
                        <span
                          key={item.id}
                          className={cn(item.defaultHidden && "opacity-55")}
                          title={
                            item.defaultHidden
                              ? "Hidden by default (toggleable in Topics)"
                              : "Shown by default"
                          }
                        >
                          <Badge
                            text={
                              item.defaultHidden
                                ? `${item.label} (hidden)`
                                : item.label
                            }
                            size="sm"
                            color={topicLabelBadgeColor(
                              item.label,
                              previewNames,
                            )}
                          />
                        </span>
                      ))}
                    </div>
                  )}
                </section>

                <section className="flex flex-col gap-2 border-t pt-3">
                  <span className="text-xs font-bold">Clustering mode</span>
                  <RadioGroup
                    value={clusteringMode}
                    onValueChange={(next) =>
                      setClusteringMode(next as TopicFacetClusteringMode)
                    }
                  >
                    <label
                      htmlFor={perLabelId}
                      className={cn(
                        "hover:bg-accent/50 flex cursor-pointer items-start gap-2.5 rounded-md border p-3 text-sm transition-colors",
                        clusteringMode === "per_label" &&
                          "border-primary bg-primary/5",
                      )}
                    >
                      <span className="mt-0.5">
                        <RadioGroup.Item id={perLabelId} value="per_label" />
                      </span>
                      <span className="flex flex-col gap-0.5">
                        <span className="text-xs font-bold">
                          Cluster within each category
                        </span>
                        <span className="text-muted-foreground text-xs">
                          Finds topics separately per label so smaller
                          categories stay visible and form distinct scatter map
                          islands.
                        </span>
                      </span>
                    </label>
                    <label
                      htmlFor={globalId}
                      className={cn(
                        "hover:bg-accent/50 flex cursor-pointer items-start gap-2.5 rounded-md border p-3 text-sm transition-colors",
                        clusteringMode === "global" &&
                          "border-primary bg-primary/5",
                      )}
                    >
                      <span className="mt-0.5">
                        <RadioGroup.Item id={globalId} value="global" />
                      </span>
                      <span className="flex flex-col gap-0.5">
                        <span className="text-xs font-bold">
                          Cluster across all traces
                        </span>
                        <span className="text-muted-foreground text-xs">
                          Finds topics across the entire facet regardless of
                          label while keeping categories for trace filtering and
                          badges.
                        </span>
                      </span>
                    </label>
                  </RadioGroup>
                </section>
              </div>
            )}
          </section>

          {activeRule && (
            <label
              htmlFor={addToRuleId}
              className="flex cursor-pointer items-start gap-2.5 rounded-md border px-3 py-2.5 text-sm"
            >
              <Checkbox
                id={addToRuleId}
                checked={addToRule}
                onCheckedChange={(checked) => setAddToRule(checked === true)}
              />
              <span className="flex flex-col gap-0.5">
                <span className="text-xs font-bold">
                  Add to live map “{activeRule.name}”
                </span>
                <span className="text-muted-foreground text-xs">
                  Enables this facet on the current map so future traces and
                  refits include it automatically.
                </span>
              </span>
            </label>
          )}

          {validationError && <TopicsErrorMessage message={validationError} />}
          {mutationError && <TopicsErrorMessage message={mutationError} />}
        </div>
      </Dialog.Body>
    </Dialog>
  );
}

/**
 * Controlled wrapper for opening CreateTopicFacetDialog as a sibling of another
 * dialog (e.g. New map, Edit map, New snapshot) without shadowing the outer
 * dialog's Radix root.
 */
function NestedCreateTopicFacetDialog({
  open,
  onOpenChange,
  projectId,
  activeRule,
  onCreated,
}: Omit<CreateTopicFacetDialogProps, "closeDialog"> & {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      {open ? (
        <CreateTopicFacetDialog
          projectId={projectId}
          activeRule={activeRule}
          onCreated={onCreated}
          closeDialog={() => onOpenChange(false)}
        />
      ) : null}
    </DialogPrimitive.Root>
  );
}

CreateTopicFacetDialog.Nested = NestedCreateTopicFacetDialog;
