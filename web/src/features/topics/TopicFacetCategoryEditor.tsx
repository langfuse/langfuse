import { useState } from "react";
import { Eye, EyeOff, Plus, X } from "@langfuse/icons";
import { Badge } from "@/src/components/design-system/Badge/Badge";
import { Button } from "@/src/components/design-system/Button/Button";
import { IconButton } from "@/src/components/design-system/IconButton/IconButton";
import { Input } from "@/src/components/design-system/fields/Input/Input";
import { cn } from "@/src/utils/tailwind";
import { topicLabelBadgeColor } from "./prepare-topic-display";
import {
  duplicateCategoryLabels,
  MAX_CATEGORIES,
  trimCategories,
  type CategoryDraft,
} from "./topic-facet-draft";

type TopicFacetCategoryEditorProps = {
  categories: CategoryDraft[];
  onChange: (categories: CategoryDraft[]) => void;
};

/** Edits a facet's category list: labels, hidden-by-default, add/remove, badge preview. */
export function TopicFacetCategoryEditor({
  categories,
  onChange,
}: TopicFacetCategoryEditorProps) {
  const [newCategoryInput, setNewCategoryInput] = useState("");
  const trimmed = trimCategories(categories);
  const duplicates = duplicateCategoryLabels(categories);
  const previewNames = trimmed.map((item) => item.label);

  const update = (id: number, patch: Partial<CategoryDraft>) =>
    onChange(
      categories.map((item) => (item.id === id ? { ...item, ...patch } : item)),
    );

  const addCategory = () => {
    if (categories.length >= MAX_CATEGORIES) return;
    const nextId = Math.max(0, ...categories.map((item) => item.id)) + 1;
    onChange([
      ...categories,
      { id: nextId, label: newCategoryInput.trim(), defaultHidden: false },
    ]);
    setNewCategoryInput("");
  };

  return (
    <section className="flex flex-col gap-2">
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-xs font-bold">
          Categories{" "}
          <span className="text-muted-foreground font-normal">
            ({trimmed.length}/{MAX_CATEGORIES})
          </span>
        </span>
        <span className="text-muted-foreground text-xs">
          Toggle eye to hide noisy labels by default
        </span>
      </div>

      <div className="flex flex-col gap-2">
        {categories.map((category, index) => {
          const label = category.label.trim();
          const isDuplicate =
            label.length > 0 && duplicates.has(label.toLowerCase());
          return (
            <div key={category.id} className="flex items-center gap-2">
              <div className="min-w-0 flex-1">
                <Input
                  aria-label={`Category ${index + 1}`}
                  placeholder={`Category ${index + 1}`}
                  value={category.label}
                  maxLength={60}
                  onChange={(event) =>
                    update(category.id, { label: event.target.value })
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
                onClick={() =>
                  update(category.id, {
                    defaultHidden: !category.defaultHidden,
                  })
                }
                title={
                  category.defaultHidden
                    ? "Hidden by default in Topics views (click to show by default)"
                    : "Visible by default (click to hide by default)"
                }
                className={cn(
                  "focus-visible:ring-ring inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-md border px-2.5 text-xs transition-colors focus-visible:ring-2 focus-visible:outline-hidden",
                  category.defaultHidden
                    ? "bg-muted/40 text-muted-foreground border-dashed"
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
                onClick={() =>
                  onChange(categories.filter((item) => item.id !== category.id))
                }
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
              onChange={(event) => setNewCategoryInput(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  if (newCategoryInput.trim()) addCategory();
                }
              }}
            />
          </div>
          <Button
            text="Add category"
            icon={Plus}
            variant="secondary"
            size="sm"
            onClick={addCategory}
          />
        </div>
      )}

      {previewNames.length > 0 && (
        <div className="bg-muted/30 mt-1 flex flex-wrap items-center gap-1.5 rounded-md px-3 py-2 text-xs">
          <span className="text-muted-foreground mr-1">Preview:</span>
          {trimmed.map((item) => (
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
                  item.defaultHidden ? `${item.label} (hidden)` : item.label
                }
                size="sm"
                color={topicLabelBadgeColor(item.label, previewNames)}
              />
            </span>
          ))}
        </div>
      )}
    </section>
  );
}
