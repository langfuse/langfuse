import { useState, type ComponentProps } from "react";
import { singleFilter, type FilterState } from "@langfuse/shared";
import { isEqual } from "lodash";
import { type ControlledFilterBuilderEditor } from "@/src/features/filters/components/ControlledFilterBuilderEditor/ControlledFilterBuilderEditor";

type EditorProps = ComponentProps<typeof ControlledFilterBuilderEditor>;
type Draft = EditorProps["draft"];

const closedPicker = { status: "closed" } as const;

export function useFilterEditorSession({
  initialFilters,
  appliedFilters,
  editorFilters = appliedFilters,
  preserveIncompleteEdits = false,
}: {
  initialFilters: FilterState;
  appliedFilters?: FilterState;
  editorFilters?: FilterState;
  preserveIncompleteEdits?: boolean;
}) {
  const [uncontrolledFilters, setUncontrolledFilters] =
    useState(initialFilters);
  const [replacement, setReplacement] = useState(() => {
    if (editorFilters && !isEqual(initialFilters, editorFilters)) {
      return { filters: initialFilters, replaces: editorFilters };
    }
  });
  const [incompleteEdits, setIncompleteEdits] = useState<{
    rows: { index: number; filter: Draft[number] }[];
    applied: FilterState;
  }>();
  const [picker, setPicker] = useState<{
    state: EditorProps["pickerState"];
    applied: FilterState | undefined;
  }>();

  let filters = editorFilters ?? uncontrolledFilters;
  if (replacement && isEqual(replacement.replaces, editorFilters)) {
    filters = replacement.filters;
  }
  const draft: Draft[number][] = [...filters];
  if (
    incompleteEdits &&
    (appliedFilters === undefined ||
      preserveIncompleteEdits ||
      isEqual(incompleteEdits.applied, appliedFilters))
  ) {
    for (const { index, filter } of incompleteEdits.rows) {
      draft.splice(index, 0, filter);
    }
  }

  return {
    draft: draft.length > 0 ? draft : [{}],
    pickerState:
      picker && isEqual(picker.applied, appliedFilters)
        ? picker.state
        : closedPicker,
    setPickerState: (state: EditorProps["pickerState"]) =>
      setPicker(
        state.status === "closed"
          ? undefined
          : { state, applied: appliedFilters },
      ),
    editDraft: (next: Draft, validFilters: FilterState) => {
      const rows = next.flatMap((filter, index) =>
        singleFilter.safeParse(filter).success ? [] : [{ index, filter }],
      );
      setIncompleteEdits(
        rows.length > 0 ? { rows, applied: validFilters } : undefined,
      );
      setReplacement(undefined);
      if (appliedFilters === undefined) setUncontrolledFilters(validFilters);
      setPicker((current) =>
        current && isEqual(current.applied, appliedFilters)
          ? {
              ...current,
              applied: appliedFilters === undefined ? undefined : validFilters,
            }
          : undefined,
      );
    },
  };
}
