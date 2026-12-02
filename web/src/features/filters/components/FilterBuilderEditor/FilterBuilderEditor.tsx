import { type ComponentProps } from "react";
import { type FilterState } from "@langfuse/shared";
import { useFilterEditorSession } from "@/src/features/filters/hooks/useFilterEditorSession";
import { ControlledFilterBuilderEditor } from "../ControlledFilterBuilderEditor/ControlledFilterBuilderEditor";

type ControlledEditorProps = ComponentProps<
  typeof ControlledFilterBuilderEditor
>;

export function FilterBuilderEditor({
  value,
  onChange,
  ...props
}: Pick<
  ControlledEditorProps,
  "columns" | "layout" | "operators" | "disabled" | "onAnalyticsEvent"
> & {
  value: FilterState;
  onChange: (filters: FilterState) => void;
}) {
  const editor = useFilterEditorSession({
    appliedFilters: value,
  });

  return (
    <ControlledFilterBuilderEditor
      {...props}
      draft={editor.draft}
      pickerState={editor.pickerState}
      onPickerStateChange={editor.setPickerState}
      onDraftChange={(draft, { validFilters }) => {
        editor.editDraft(draft, validFilters);
        onChange(validFilters);
      }}
    />
  );
}
