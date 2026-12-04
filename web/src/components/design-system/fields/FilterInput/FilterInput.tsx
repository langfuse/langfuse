import { useState, type ComponentProps } from "react";
import { Badge } from "@/src/components/design-system/Badge/Badge";
import { FilterBuilderDropdown } from "../../FilterBuilderDropdown/FilterBuilderDropdown";
import { FilterPill } from "@/src/components/design-system/FilterPill/FilterPill";
import { SelectControl } from "@/src/components/design-system/fields/internal/SelectControl/SelectControl";

export function FilterInput({
  label = "Filters",
  width = "fit",
  summary = [],
  responsiveSummary = false,
  aiFilterGeneration,
  ...props
}: Omit<
  ComponentProps<typeof FilterBuilderDropdown>,
  "children" | "aiFilterGeneration" | "replacement" | "onAfterOpenChange"
> & {
  label?: string;
  width?: "fit" | "full";
  summary?: readonly ComponentProps<typeof FilterPill>[];
  responsiveSummary?: boolean;
  aiFilterGeneration?: NonNullable<
    ComponentProps<typeof FilterBuilderDropdown>["aiFilterGeneration"]
  >["config"];
}) {
  const [replacement, setReplacement] =
    useState<ComponentProps<typeof FilterBuilderDropdown>["replacement"]>();
  const count = props.value.length;
  const showSummary = count > 0 && count < 3 && summary.length > 0;
  return (
    <FilterBuilderDropdown
      {...props}
      replacement={replacement}
      onAfterOpenChange={(open) => {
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
      {({ getTriggerProps, clear }) => (
        <div
          className={
            width === "full" ? "w-full min-w-0" : "w-fit max-w-full min-w-0"
          }
        >
          <SelectControl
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
                className="ph-no-capture flex min-w-0 items-center overflow-hidden pr-1.5"
                title={[
                  label,
                  ...summary.map(({ column, operator, value }) =>
                    [column, operator, value].filter(Boolean).join(" "),
                  ),
                ].join(" · ")}
              >
                <span className="truncate" title={label}>
                  {label}
                </span>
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
                      showSummary && responsiveSummary
                        ? "ml-1.5 flex shrink-0 @6xl:hidden"
                        : "ml-1.5 flex shrink-0"
                    }
                  >
                    <Badge color="filled" size="sm" text={String(count)} />
                  </span>
                )}
              </span>
            </button>
          </SelectControl>
        </div>
      )}
    </FilterBuilderDropdown>
  );
}
