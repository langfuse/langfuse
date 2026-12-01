import { useLayoutEffect, useState, type ComponentProps } from "react";
import { singleFilter, type FilterState } from "@langfuse/shared";
import { isEqual } from "lodash";
import { type ControlledFilterBuilderEditor } from "@/src/features/filters/components/ControlledFilterBuilderEditor/ControlledFilterBuilderEditor";

type EditorProps = ComponentProps<typeof ControlledFilterBuilderEditor>;
type Draft = EditorProps["draft"];

export function useFilterEditorSession({
  initialFilters,
  appliedFilters,
  editorFilters = appliedFilters,
}: {
  initialFilters: FilterState;
  appliedFilters?: FilterState;
  editorFilters?: FilterState;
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
  const [pickerState, setPickerState] = useState<EditorProps["pickerState"]>({
    status: "closed",
  });
  const [pendingEdit, setPendingEdit] = useState<{
    previousFilters: FilterState[];
    latestFilters: FilterState;
    draft: Draft;
  }>();
  const appliedIndex =
    pendingEdit?.previousFilters.findIndex((filters) =>
      isEqual(filters, appliedFilters),
    ) ?? -1;
  const awaitingAppliedFilters = pendingEdit !== undefined && appliedIndex >= 0;
  const replacedAppliedFilters =
    !awaitingAppliedFilters &&
    incompleteEdits !== undefined &&
    appliedFilters !== undefined &&
    !isEqual(incompleteEdits.applied, appliedFilters);

  useLayoutEffect(() => {
    if (replacedAppliedFilters) {
      setIncompleteEdits(undefined);
      setPickerState({ status: "closed" });
    }
  }, [replacedAppliedFilters]);

  useLayoutEffect(() => {
    if (!pendingEdit || appliedIndex === 0) return;
    setPendingEdit(
      appliedIndex < 0
        ? undefined
        : {
            ...pendingEdit,
            previousFilters: pendingEdit.previousFilters.slice(appliedIndex),
          },
    );
  }, [pendingEdit, appliedIndex]);

  let filters = editorFilters ?? uncontrolledFilters;
  if (replacement && isEqual(replacement.replaces, editorFilters)) {
    filters = replacement.filters;
  }
  const draft: Draft[number][] = awaitingAppliedFilters
    ? [...pendingEdit.draft]
    : [...filters];
  if (!awaitingAppliedFilters && incompleteEdits && !replacedAppliedFilters) {
    for (const { index, filter } of incompleteEdits.rows) {
      draft.splice(index, 0, filter);
    }
  }

  return {
    draft: draft.length > 0 ? draft : [{}],
    pickerState,
    setPickerState,
    editDraft: (next: Draft, validFilters: FilterState) => {
      const rows = next.flatMap((filter, index) =>
        singleFilter.safeParse(filter).success ? [] : [{ index, filter }],
      );
      setIncompleteEdits(
        rows.length > 0 ? { rows, applied: validFilters } : undefined,
      );
      setReplacement(undefined);
      if (appliedFilters === undefined) {
        setUncontrolledFilters(validFilters);
      } else {
        // A URL update for an earlier click can arrive while a newer edit is pending.
        setPendingEdit((current) => {
          if (
            current?.previousFilters.some((filters) =>
              isEqual(filters, appliedFilters),
            )
          ) {
            const previousFilters = isEqual(current.latestFilters, validFilters)
              ? current.previousFilters
              : [...current.previousFilters, current.latestFilters];
            return {
              previousFilters,
              latestFilters: validFilters,
              draft: next,
            };
          }
          if (isEqual(appliedFilters, validFilters)) return undefined;
          const previousFilters = [appliedFilters];
          return { previousFilters, latestFilters: validFilters, draft: next };
        });
      }
    },
  };
}
