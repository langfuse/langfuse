import { Eye, EyeOff } from "@langfuse/icons";
import { Button } from "@/src/components/design-system/Button/Button";
import { cn } from "@/src/utils/tailwind";
import {
  topicLabelBadgeColor,
  type TopicLabelBadgeColor,
} from "./prepare-topic-display";

const DOT_CLASS: Record<TopicLabelBadgeColor, string> = {
  error: "bg-red-500 dark:bg-red-400",
  success: "bg-emerald-500 dark:bg-emerald-400",
  warning: "bg-amber-500 dark:bg-amber-400",
  filled: "bg-muted-foreground/70",
  violet: "bg-violet-500 dark:bg-violet-400",
  blue: "bg-blue-500 dark:bg-blue-400",
  teal: "bg-teal-500 dark:bg-teal-400",
  green: "bg-green-500 dark:bg-green-400",
  amber: "bg-amber-500 dark:bg-amber-400",
  pink: "bg-pink-500 dark:bg-pink-400",
};

type TopicLabelFilterPillsProps = {
  categories: readonly string[];
  defaultHidden?: readonly string[];
  visibleLabels: readonly string[];
  labelCounts?: readonly { label: string; count: number }[];
  onToggleLabel: (label: string) => void;
  onShowAll: () => void;
  onResetDefaults: () => void;
};

/** Interactive category filter bar shared across Treemap, Scatter, and Mobile views. */
export function TopicLabelFilterPills({
  categories,
  defaultHidden = [],
  visibleLabels,
  labelCounts = [],
  onToggleLabel,
  onShowAll,
  onResetDefaults,
}: TopicLabelFilterPillsProps) {
  const activeSet = new Set(visibleLabels);
  const defaultHiddenSet = new Set(defaultHidden);
  const countByLabel = new Map(
    labelCounts.map((entry) => [entry.label, entry.count]),
  );
  const allShown = categories.every((category) => activeSet.has(category));
  const defaultVisible = categories.filter(
    (category) => !defaultHiddenSet.has(category),
  );
  const matchesDefault =
    defaultVisible.length > 0 &&
    defaultVisible.length === activeSet.size &&
    defaultVisible.every((category) => activeSet.has(category));

  return (
    <div
      role="group"
      aria-label="Category filters"
      className="ph-no-capture flex shrink-0 flex-wrap items-center gap-1.5 border-b px-4 py-2 text-xs"
    >
      <span className="text-muted-foreground mr-1 font-medium">Categories</span>
      {categories.map((category) => {
        const active = activeSet.has(category);
        const count = countByLabel.get(category);
        const color = topicLabelBadgeColor(category, categories);
        return (
          <button
            key={category}
            type="button"
            aria-pressed={active}
            onClick={() => onToggleLabel(category)}
            title={
              active
                ? `Hide ${category} topics and traces`
                : `Show ${category} topics and traces`
            }
            className={cn(
              "focus-visible:ring-ring inline-flex h-6.5 cursor-pointer items-center gap-1.5 rounded-full border px-2.5 text-xs transition-colors focus-visible:ring-2 focus-visible:outline-hidden",
              active
                ? "border-foreground/20 bg-accent text-foreground font-medium hover:bg-accent/80"
                : "border-border text-muted-foreground border-dashed bg-transparent opacity-70 hover:opacity-100",
            )}
          >
            <span
              aria-hidden
              className={cn(
                "size-1.5 shrink-0 rounded-full",
                active ? DOT_CLASS[color] : "bg-muted-foreground/40",
              )}
            />
            <span>{category}</span>
            {count !== undefined && (
              <span className="text-muted-foreground font-mono text-[11px] tabular-nums">
                {count.toLocaleString()}
              </span>
            )}
            {active ? (
              <Eye size="sm" color="muted" aria-hidden />
            ) : (
              <EyeOff size="sm" color="muted" aria-hidden />
            )}
          </button>
        );
      })}
      <div className="ml-auto flex items-center gap-1">
        {!allShown && (
          <Button
            text="Show all"
            variant="ghost"
            size="sm"
            onClick={onShowAll}
          />
        )}
        {defaultHidden.length > 0 && !matchesDefault && (
          <Button
            text="Reset"
            variant="ghost"
            size="sm"
            onClick={onResetDefaults}
          />
        )}
      </div>
    </div>
  );
}
