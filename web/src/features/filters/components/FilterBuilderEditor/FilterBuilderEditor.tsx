import { type ComponentProps } from "react";
import { type FilterState } from "@langfuse/shared";
import { useFilterEditorSession } from "@/src/features/filters/hooks/useFilterEditorSession";
import { ControlledFilterBuilderEditor } from "../ControlledFilterBuilderEditor/ControlledFilterBuilderEditor";

type ControlledEditorProps = ComponentProps<
  typeof ControlledFilterBuilderEditor
>;

export function FilterBuilderEditor({
  initialFilters,
  appliedFilters,
  onFiltersChange,
  ...props
}: Pick<
  ControlledEditorProps,
  "columns" | "operators" | "disabled" | "onAnalyticsEvent"
> & {
  onFiltersChange: (filters: FilterState) => void;
  /** Seed for this editing session. Remount to reset an in-progress draft. */
  initialFilters: FilterState;
  /** Current applied filters. External replacements discard incomplete edits. */
  appliedFilters: FilterState;
}) {
  const editor = useFilterEditorSession({
    initialFilters,
    appliedFilters,
  });

  return (
    <ControlledFilterBuilderEditor
      {...props}
      draft={editor.draft}
      pickerState={editor.pickerState}
      onPickerStateChange={editor.setPickerState}
      onDraftChange={(draft, { validFilters }) => {
        editor.editDraft(draft, validFilters);
        onFiltersChange(validFilters);
      }}
    />
  );
}
