import { useState, type ComponentProps } from "react";
import { FilterBuilderDropdown } from "../FilterBuilderDropdown/FilterBuilderDropdown";
import { type AiFilterGenerationConfig } from "../AiFilterPanel/AiFilterPanel";
import { FilterPill } from "../FilterPill/FilterPill";
import { SelectControl } from "../internal/SelectControl/SelectControl";

export function FilterInput({
  label = "Filters",
  summary = [],
  responsiveSummary = false,
  aiFilterGeneration,
  ...props
}: Omit<
  ComponentProps<typeof FilterBuilderDropdown>,
  "children" | "aiFilterGeneration" | "replacement" | "onOpenChange"
> & {
  label?: string;
  summary?: readonly ComponentProps<typeof FilterPill>[];
  responsiveSummary?: boolean;
  aiFilterGeneration?: AiFilterGenerationConfig;
}) {
  const [replacement, setReplacement] =
    useState<ComponentProps<typeof FilterBuilderDropdown>["replacement"]>();
  const count = props.value.length;
  const showSummary = count > 0 && count < 3 && summary.length > 0;
  return (
    <FilterBuilderDropdown
      {...props}
      replacement={replacement}
      onOpenChange={(open) => {
        if (!open) setReplacement(undefined);
      }}
      aiFilterGeneration={
        aiFilterGeneration && {
          config: aiFilterGeneration,
          onGenerated: (filters) => {
            setReplacement((previous) => ({
              filters,
              version: (previous?.version ?? 0) + 1,
            }));
            props.onChange(filters);
          },
        }
      }
    >
      {({ getTriggerProps, clear, open }) => (
        <SelectControl
          focused={open}
          clear={
            count > 0
              ? { label: "Clear all filters", onClear: clear }
              : undefined
          }
        >
          <button
            {...getTriggerProps()}
            type="button"
            aria-label={count > 0 ? `${label} (${count})` : label}
            className="min-w-0 cursor-pointer"
          >
            <span
              className="ph-no-capture min-w-0 truncate"
              title={[
                label,
                ...summary.map(({ column, operator, value }) =>
                  [column, operator, value].filter(Boolean).join(" "),
                ),
              ].join(" · ")}
            >
              {label}
              {showSummary &&
                summary.map((token, index) => (
                  <span
                    key={index}
                    className={
                      responsiveSummary ? "ml-2 hidden @6xl:inline" : "ml-2"
                    }
                  >
                    <FilterPill {...token} />
                  </span>
                ))}
              {count > 0 && (!showSummary || responsiveSummary) && (
                <span
                  className={
                    showSummary && responsiveSummary ? "@6xl:hidden" : undefined
                  }
                >
                  {" "}
                  ({count})
                </span>
              )}
            </span>
          </button>
        </SelectControl>
      )}
    </FilterBuilderDropdown>
  );
}
