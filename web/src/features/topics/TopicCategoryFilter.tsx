import { ListFilter } from "@langfuse/icons";
import { Button } from "@/src/components/design-system/Button/Button";
import { Checkbox } from "@/src/components/design-system/Checkbox/Checkbox";
import { PopoverController } from "@/src/components/ui/popover";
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

type TopicCategoryFilterProps = {
  categories: readonly string[];
  defaultHidden?: readonly string[];
  visibleLabels: readonly string[];
  labelCounts?: readonly { label: string; count: number }[];
  onChange: (labels: string[]) => void;
};

/** One "N of M categories" trigger for the header; the category list lives in a popover. */
export function TopicCategoryFilter({
  categories,
  defaultHidden = [],
  visibleLabels,
  labelCounts = [],
  onChange,
}: TopicCategoryFilterProps) {
  const visible = new Set(visibleLabels);
  const counts = new Map(labelCounts.map(({ label, count }) => [label, count]));
  const total = categories.reduce((sum, c) => sum + (counts.get(c) ?? 0), 0);
  const defaults = categories.filter((c) => !defaultHidden.includes(c));
  const isDefault =
    defaults.length === visible.size && defaults.every((c) => visible.has(c));
  // Keeps the category order stable however labels were toggled.
  const ordered = (next: Set<string>) => categories.filter((c) => next.has(c));
  const toggle = (label: string) => {
    const next = new Set(visible);
    if (next.has(label)) next.delete(label);
    else next.add(label);
    onChange(ordered(next));
  };

  return (
    <PopoverController
      align="start"
      contentClassName="ph-no-capture w-64 p-1"
      disabled={false}
      modal={false}
      renderContent={() => (
        <>
          {categories.map((c) => {
            const count = counts.get(c) ?? 0;
            return (
              <div
                key={c}
                className="hover:bg-accent group flex items-center gap-2 rounded-sm px-2 py-1.5 text-sm"
              >
                <Checkbox
                  checked={visible.has(c)}
                  onCheckedChange={() => toggle(c)}
                  aria-label={`Show ${c}`}
                />
                <span
                  aria-hidden
                  className={cn(
                    "size-2 rounded-full",
                    DOT_CLASS[topicLabelBadgeColor(c, categories)],
                  )}
                />
                <span className="min-w-0 flex-1 truncate" title={c}>
                  {c}
                </span>
                <span className="hidden group-hover:inline">
                  <Button
                    text="Only"
                    variant="ghost"
                    size="sm"
                    onClick={() => onChange([c])}
                  />
                </span>
                <span className="text-muted-foreground font-mono text-xs tabular-nums">
                  {count.toLocaleString()} ·{" "}
                  {total ? Math.round((count / total) * 100) : 0}%
                </span>
              </div>
            );
          })}
          <div className="mt-1 flex justify-end gap-1 border-t px-1 pt-1">
            {!isDefault && defaultHidden.length > 0 && (
              <Button
                text="Reset"
                variant="ghost"
                size="sm"
                onClick={() => onChange(defaults)}
              />
            )}
            {visible.size < categories.length && (
              <Button
                text="Show all"
                variant="ghost"
                size="sm"
                onClick={() => onChange([...categories])}
              />
            )}
          </div>
        </>
      )}
    >
      {({ Trigger }) => (
        <Trigger asChild>
          <Button
            text={
              visible.size === categories.length
                ? "All categories"
                : `${visible.size} of ${categories.length} categories`
            }
            icon={ListFilter}
            variant="outline"
            size="sm"
          />
        </Trigger>
      )}
    </PopoverController>
  );
}
