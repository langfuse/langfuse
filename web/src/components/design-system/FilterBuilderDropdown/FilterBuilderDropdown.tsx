import { AiFilterPanel } from "../AiFilterPanel/AiFilterPanel";
import { useState, type ComponentProps } from "react";
import { type FilterState } from "@langfuse/shared";
import { FilterBuilderEditor } from "../FilterBuilderEditor/FilterBuilderEditor";
import { FloatingController } from "../FloatingController/FloatingController";

type EditorProps = ComponentProps<typeof FilterBuilderEditor>;
type EditorAnalyticsEvent = Parameters<
  NonNullable<EditorProps["onAnalyticsEvent"]>
>[0];

export function FilterBuilderDropdown({
  value,
  onChange,
  onAnalyticsEvent,
  aiFilterGeneration,
  replacement,
  onOpenChange: onVisibilityChange,
  children,
  ...editorProps
}: Pick<EditorProps, "columns"> & {
  /** Applied filters. Incomplete edits survive external value updates. */
  value: FilterState;
  onChange: EditorProps["onFiltersChange"];
  aiFilterGeneration?: ComponentProps<typeof AiFilterPanel>;
  replacement?: { filters: FilterState; version: number };
  onOpenChange?: (open: boolean) => void;
  onAnalyticsEvent?: (
    event:
      | EditorAnalyticsEvent
      | { type: "opened" }
      | { type: "closed"; filterCount: number },
  ) => void;
  children: (
    controls: Parameters<
      ComponentProps<typeof FloatingController>["children"]
    >[0] & {
      open: boolean;
      clear: () => void;
    },
  ) => ReturnType<ComponentProps<typeof FloatingController>["children"]>;
}) {
  const [open, setOpen] = useState(false);
  const count = value.length;

  const onOpenChange = (nextOpen: boolean) => {
    setOpen(nextOpen);
    onVisibilityChange?.(nextOpen);
    onAnalyticsEvent?.(
      nextOpen
        ? { type: "opened" }
        : { type: "closed", filterCount: value.length },
    );
  };

  const clear = () => {
    if (open) onOpenChange(false);
    onAnalyticsEvent?.({ type: "cleared", clearedCount: count });
    onChange([]);
  };

  return (
    <FloatingController
      open={open}
      interaction="click"
      placement="bottom-start"
      isScrollable
      onOpenChange={onOpenChange}
      renderContent={(props) => (
        <div
          {...props}
          className="ph-no-capture bg-popover text-popover-foreground grid w-max max-w-[min(38rem,calc(100vw-2rem))] gap-2 overflow-auto rounded-lg border p-3 shadow-md"
        >
          {open && aiFilterGeneration && (
            <AiFilterPanel
              key={aiFilterGeneration.config.status}
              {...aiFilterGeneration}
            />
          )}
          <FilterBuilderEditor
            key={replacement?.version ?? 0}
            {...editorProps}
            onFiltersChange={onChange}
            initialFilters={replacement?.filters ?? value}
            appliedFilters={value}
            onAnalyticsEvent={onAnalyticsEvent}
          />
        </div>
      )}
    >
      {(controls) => children({ ...controls, open, clear })}
    </FloatingController>
  );
}
