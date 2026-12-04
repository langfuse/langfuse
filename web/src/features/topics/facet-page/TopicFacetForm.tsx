import { useState, type ReactNode } from "react";
import { type TopicFacetClusteringMode } from "@langfuse/shared/topics";
import { Badge } from "@/src/components/design-system/Badge/Badge";
import { Button } from "@/src/components/design-system/Button/Button";
import { Input } from "@/src/components/design-system/fields/Input/Input";
import { Switch } from "@/src/components/design-system/Switch/Switch";
import { Tabs } from "@/src/components/design-system/Tabs/Tabs";
import { Textarea } from "@/src/components/ui/textarea";
import { cn } from "@/src/utils/tailwind";
import { topicLabelBadgeColor } from "../prepare-topic-display";
import { TopicFacetCategoryEditor } from "../TopicFacetCategoryEditor";
import { trimCategories, type FacetDraft } from "../topic-facet-draft";

type TopicFacetFormProps = {
  draft: FacetDraft;
  onChange: (draft: FacetDraft) => void;
  /** Built-in facets show their definition without editing. */
  readOnly: boolean;
  /** Saving a version keeps the facet's name, so editing hides it from change. */
  lockName?: boolean;
  /** New facets can start from a copy of a built-in facet. */
  startFrom?: {
    options: readonly { id: string; name: string }[];
    selectedId: string | null;
    onSelect: (facetId: string | null) => void;
  };
};

/** The facet's prompt, optional categories and name, as numbered steps. */
export function TopicFacetForm({
  draft,
  onChange,
  readOnly,
  lockName = false,
  startFrom,
}: TopicFacetFormProps) {
  const [editingCategories, setEditingCategories] = useState(false);
  const set = (patch: Partial<FacetDraft>) => onChange({ ...draft, ...patch });
  const categoryNames = trimCategories(draft.categories).map((c) => c.label);
  const basedOn = startFrom?.options.find(
    (option) => option.id === startFrom.selectedId,
  );

  return (
    <div className="ph-no-capture flex flex-col">
      <Step index={1} title="What to look for">
        {startFrom && (
          <div className="flex flex-wrap items-center gap-1.5 text-sm">
            <span className="text-muted-foreground mr-1">Start from</span>
            {[{ id: null, name: "Blank" }, ...startFrom.options].map(
              (option) => {
                const active = startFrom.selectedId === option.id;
                return (
                  <button
                    key={option.id ?? "blank"}
                    type="button"
                    aria-pressed={active}
                    onClick={() => startFrom.onSelect(option.id)}
                    className={cn(
                      "cursor-pointer rounded-full border px-2.5 py-0.5 text-xs",
                      active
                        ? "bg-accent text-foreground border-foreground/20 font-medium"
                        : "text-muted-foreground hover:bg-accent/50",
                    )}
                  >
                    {option.name}
                  </button>
                );
              },
            )}
          </div>
        )}
        <p className="text-muted-foreground text-sm">
          {basedOn
            ? `Copied from the built-in ${basedOn.name} facet. Adapt it freely; your edits create a separate facet and ${basedOn.name} stays unchanged.`
            : "Tell the model what to summarize for each trace. Topics clusters these summaries, so describe a pattern, not the specific user."}
        </p>
        <Textarea
          aria-label="Summary instructions"
          className="min-h-[340px]"
          rows={16}
          maxLength={4000}
          placeholder="Describe whether and why the user needed escalation or got blocked, focusing on the root cause."
          value={draft.prompt}
          disabled={readOnly}
          onChange={(event) => set({ prompt: event.target.value })}
        />
      </Step>

      <Step
        index={2}
        title="Categories (optional)"
        aside={
          <Switch
            checked={draft.categorize}
            disabled={readOnly}
            aria-label="Categorize summaries"
            onCheckedChange={(categorize) => {
              set({ categorize });
              setEditingCategories(categorize);
            }}
          />
        }
      >
        {!draft.categorize && (
          <p className="text-muted-foreground text-sm">
            Give each trace one fixed label, such as High, Medium or Low, for
            filtering and badges.
          </p>
        )}
        {draft.categorize && !editingCategories && (
          <div className="flex flex-wrap items-center gap-1.5 text-sm">
            {trimCategories(draft.categories).map((category) => (
              <span
                key={category.id}
                className={cn(category.defaultHidden && "opacity-55")}
              >
                <Badge
                  text={
                    category.defaultHidden
                      ? `${category.label} (hidden)`
                      : category.label
                  }
                  size="sm"
                  color={topicLabelBadgeColor(category.label, categoryNames)}
                />
              </span>
            ))}
            <span className="text-muted-foreground text-xs">
              ·{" "}
              {draft.clusteringMode === "per_label"
                ? "topics within each category"
                : "topics across all traces"}
            </span>
            {!readOnly && (
              <Button
                text="Edit"
                variant="ghost"
                size="sm"
                onClick={() => setEditingCategories(true)}
              />
            )}
          </div>
        )}
        {draft.categorize && editingCategories && !readOnly && (
          <>
            <Input
              aria-label="Category guidance"
              placeholder="When does each category apply? (optional)"
              value={draft.guidance}
              maxLength={500}
              onChange={(event) => set({ guidance: event.target.value })}
            />
            <TopicFacetCategoryEditor
              categories={draft.categories}
              onChange={(categories) => set({ categories })}
            />
            <div className="flex items-center gap-3 text-sm">
              <span className="text-muted-foreground">Find topics</span>
              <Tabs
                value={draft.clusteringMode}
                onValueChange={(value) =>
                  set({ clusteringMode: value as TopicFacetClusteringMode })
                }
              >
                <Tabs.List variant="inset" size="sm" aria-label="Clustering">
                  <Tabs.Trigger
                    value="per_label"
                    label="Within each category"
                  />
                  <Tabs.Trigger value="global" label="Across all traces" />
                </Tabs.List>
              </Tabs>
              <span className="flex-1" />
              <Button
                text="Done"
                variant="secondary"
                size="sm"
                onClick={() => setEditingCategories(false)}
              />
            </div>
          </>
        )}
      </Step>

      <Step index={3} title="Name facet">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Input
            aria-label="Facet name"
            placeholder="Facet name"
            value={draft.name}
            maxLength={100}
            disabled={readOnly || lockName}
            onChange={(event) => set({ name: event.target.value })}
          />
          <Input
            aria-label="Facet description"
            placeholder="Short subtitle (optional)"
            value={draft.description}
            maxLength={500}
            disabled={readOnly || lockName}
            onChange={(event) => set({ description: event.target.value })}
          />
        </div>
      </Step>
    </div>
  );
}

function Step({
  index,
  title,
  aside,
  children,
}: {
  index: number;
  title: string;
  aside?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="flex gap-4">
      <div className="flex flex-col items-center">
        <span className="bg-foreground text-background flex size-7 shrink-0 items-center justify-center rounded-md text-sm font-bold">
          {index}
        </span>
        <span className="bg-border mt-2 w-px flex-1" />
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-3 pb-8">
        <div className="flex h-7 items-center justify-between gap-2">
          <h2 className="text-base font-bold">{title}</h2>
          {aside}
        </div>
        {children}
      </div>
    </section>
  );
}
