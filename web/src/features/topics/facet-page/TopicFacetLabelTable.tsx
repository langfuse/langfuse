import { Eye, EyeOff, Plus, Trash2 } from "@langfuse/icons";
import { Button } from "@/src/components/design-system/Button/Button";
import { IconButton } from "@/src/components/design-system/IconButton/IconButton";
import { Input } from "@/src/components/design-system/fields/Input/Input";
import { SortableList } from "@/src/components/design-system/SortableList/SortableList";
import { Tooltip } from "@/src/components/design-system/Tooltip/Tooltip";
import { cn } from "@/src/utils/tailwind";
import {
  duplicateLabelValues,
  MAX_LABEL_OPTIONS,
  newLabelOption,
  type FacetDraft,
  type LabelOptionDraft,
} from "./topic-facet-draft";

/** A labeled facet's labels: name, when it applies, hidden by default, in model order. */
export function TopicFacetLabelTable({
  draft,
  onOptionsChange,
  definitionLocked,
  configLocked,
  error,
}: {
  draft: FacetDraft;
  onOptionsChange: (options: LabelOptionDraft[]) => void;
  /** Built-in facets keep their labels; only the eye still changes. */
  definitionLocked: boolean;
  configLocked: boolean;
  error: string | null;
}) {
  const { options } = draft;
  const duplicates = duplicateLabelValues(draft);
  const update = (id: number, patch: Partial<LabelOptionDraft>) =>
    onOptionsChange(
      options.map((option) =>
        option.id === id ? { ...option, ...patch } : option,
      ),
    );
  const hidden = options
    .filter((option) => option.hidden && option.value.trim())
    .map((option) => option.value.trim());

  return (
    <section className="flex flex-col gap-2">
      <h3 className="text-sm font-bold">
        Labels{" "}
        <span className="text-muted-foreground font-normal">
          · each trace gets exactly one
        </span>
      </h3>
      <SortableList
        variant="table"
        aria-label="Labels"
        disabled={definitionLocked}
        items={options}
        getId={(option) => `label-${option.id}`}
        getLabel={(option, index) => option.value || `label ${index + 1}`}
        onReorder={(from, to) => {
          const next = [...options];
          const [moved] = next.splice(from, 1);
          next.splice(to, 0, moved);
          onOptionsChange(next);
        }}
        renderItem={(option, index) => (
          <div
            className={cn(
              "grid grid-cols-[minmax(0,1fr)_minmax(0,2fr)_auto_auto] items-center gap-2",
              option.hidden && "opacity-55",
            )}
          >
            <Input
              aria-label={`Label ${index + 1}`}
              placeholder="label"
              value={option.value}
              maxLength={64}
              disabled={definitionLocked}
              error={duplicates.has(option.value.trim().toLowerCase())}
              onChange={(event) =>
                update(option.id, { value: event.target.value })
              }
            />
            <Input
              aria-label={`When label ${index + 1} applies`}
              placeholder="When it applies (optional)"
              value={option.description}
              maxLength={500}
              disabled={definitionLocked}
              onChange={(event) =>
                update(option.id, { description: event.target.value })
              }
            />
            <Tooltip
              label={
                option.hidden
                  ? "Collapsed by default. Click to show it expanded."
                  : "Collapse by default, so maps focus on the other labels."
              }
            >
              {({ getTriggerProps }) => (
                <span {...getTriggerProps()} className="inline-flex">
                  <IconButton
                    icon={option.hidden ? EyeOff : Eye}
                    label={
                      option.hidden
                        ? `Expand ${option.value || `label ${index + 1}`} by default`
                        : `Collapse ${option.value || `label ${index + 1}`} by default`
                    }
                    size="sm"
                    variant="ghost"
                    disabled={configLocked}
                    onClick={() =>
                      update(option.id, { hidden: !option.hidden })
                    }
                  />
                </span>
              )}
            </Tooltip>
            <IconButton
              icon={Trash2}
              label={`Remove ${option.value || `label ${index + 1}`}`}
              size="sm"
              variant="ghost"
              disabled={definitionLocked || options.length <= 2}
              onClick={() =>
                onOptionsChange(options.filter((item) => item.id !== option.id))
              }
            />
          </div>
        )}
      />
      {error && <p className="text-destructive text-xs">{error}</p>}
      <div className="flex flex-wrap items-center justify-between gap-2">
        {!definitionLocked && options.length < MAX_LABEL_OPTIONS ? (
          <Button
            text="Add label"
            icon={Plus}
            variant="ghost"
            size="sm"
            onClick={() =>
              onOptionsChange([
                ...options,
                newLabelOption(Math.max(0, ...options.map((o) => o.id)) + 1),
              ])
            }
          />
        ) : (
          <span />
        )}
        <span className="text-muted-foreground inline-flex items-center gap-1 text-xs">
          Use
          <Eye size="sm" aria-label="the eye" />
          to collapse labels by default, so maps focus on the rest.
          {hidden.length > 0 && ` Collapsed: ${hidden.join(", ")}.`}
        </span>
      </div>
    </section>
  );
}
