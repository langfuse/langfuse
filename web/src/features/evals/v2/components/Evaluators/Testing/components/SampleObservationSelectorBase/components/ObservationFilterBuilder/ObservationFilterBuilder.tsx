import type { ColumnDefinition, FilterState } from "@langfuse/shared";
import { type ComponentProps } from "react";
import { ControlledFilterBuilderEditor } from "@/src/components/design-system/ControlledFilterBuilderEditor/ControlledFilterBuilderEditor";
import { useFilterEditorSession } from "@/src/components/design-system/FilterBuilderEditor/useFilterEditorSession";

export function ObservationFilterBuilder({
  columns,
  filterState,
  onChange,
  queryOnlyColumnIds,
  operators,
}: {
  columns: ColumnDefinition[];
  filterState: FilterState;
  onChange: (filters: FilterState) => void;
  queryOnlyColumnIds: string[];
  operators?: ComponentProps<typeof ControlledFilterBuilderEditor>["operators"];
}) {
  const unsupported = filterState.filter(
    (filter) =>
      !columns.some(
        ({ id, name, aliases, type }) =>
          type === filter.type &&
          (filter.column === id ||
            filter.column === name ||
            aliases?.includes(filter.column)),
      ),
  );
  const editorFilters = filterState.filter(
    (filter) => !unsupported.includes(filter),
  );
  const editor = useFilterEditorSession({
    initialFilters: editorFilters,
    editorFilters,
    appliedFilters: filterState,
  });

  return (
    <ControlledFilterBuilderEditor
      key={editor.version}
      columns={columns.map((column) => ({
        ...column,
        hiddenUnlessSelected:
          queryOnlyColumnIds.includes(column.id) ||
          queryOnlyColumnIds.includes(column.name),
        allowCustomValues: [
          "tags",
          "name",
          "traceName",
          "calledToolNames",
        ].includes(column.id),
      }))}
      draft={editor.draft}
      pickerState={editor.pickerState}
      onPickerStateChange={editor.setPickerState}
      onDraftChange={(draft, { validFilters }) => {
        const next = validFilters.map((filter) => ({
          ...filter,
          column:
            columns.find(({ name }) => name === filter.column)?.id ??
            filter.column,
        }));
        next.push(...unsupported);
        editor.editDraft(draft, next);
        onChange(next);
      }}
      operators={operators}
    />
  );
}
