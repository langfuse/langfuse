import { useState, type ComponentProps } from "react";
import { singleFilter, type FilterState } from "@langfuse/shared";
import { isEqual } from "lodash";
import { type ControlledFilterBuilderEditor } from "@/src/features/filters/components/ControlledFilterBuilderEditor/ControlledFilterBuilderEditor";

type EditorProps = ComponentProps<typeof ControlledFilterBuilderEditor>;

type EditorSession = {
  draft?: EditorProps["draft"];
  pickerState: EditorProps["pickerState"];
  version: number;
  appliedFilters: FilterState | undefined;
  editorFilters: FilterState | undefined;
  lastEmission?: FilterState;
};

export function useFilterEditorSession({
  initialFilters,
  appliedFilters,
  editorFilters = appliedFilters,
  preserveIncompleteEdits = false,
  resetOnAppliedFiltersChange = true,
}: {
  initialFilters: FilterState;
  appliedFilters?: FilterState;
  editorFilters?: FilterState;
  preserveIncompleteEdits?: boolean;
  resetOnAppliedFiltersChange?: boolean;
}) {
  const [session, setSession] = useState<EditorSession>(() => {
    const hasExplicitSeed =
      editorFilters !== undefined && !isEqual(initialFilters, editorFilters);
    const seed = initialFilters.length > 0 ? initialFilters : [{}];
    return {
      draft: hasExplicitSeed ? seed : undefined,
      pickerState: { status: "closed" },
      version: 0,
      appliedFilters,
      editorFilters,
    };
  });

  const editorFiltersChanged = !isEqual(session.editorFilters, editorFilters);
  const appliedFiltersChanged = !isEqual(
    session.appliedFilters,
    appliedFilters,
  );
  if (editorFiltersChanged || appliedFiltersChanged) {
    const isEcho =
      appliedFiltersChanged && isEqual(session.lastEmission, appliedFilters);
    const keepDraft =
      preserveIncompleteEdits &&
      session.draft?.some((filter) => !singleFilter.safeParse(filter).success);
    const shouldReset =
      editorFiltersChanged ||
      (resetOnAppliedFiltersChange && appliedFiltersChanged);
    const next = {
      ...session,
      editorFilters,
      appliedFilters,
      lastEmission: appliedFiltersChanged ? undefined : session.lastEmission,
    };
    if (shouldReset && editorFilters && !isEcho && !keepDraft) {
      setSession({
        ...next,
        draft: undefined,
        pickerState: { status: "closed" },
        version: session.version + 1,
      });
    } else {
      setSession(next);
    }
  }

  const filters = editorFilters ?? initialFilters;
  const draft: EditorProps["draft"] =
    session.draft ?? (filters.length > 0 ? filters : [{}]);

  return {
    draft,
    version: session.version,
    pickerState: session.pickerState,
    setPickerState: (pickerState: EditorProps["pickerState"]) =>
      setSession((current) => ({ ...current, pickerState })),
    editDraft: (draft: EditorProps["draft"], emittedFilters: FilterState) =>
      setSession((current) => ({
        ...current,
        draft,
        lastEmission: isEqual(current.appliedFilters, emittedFilters)
          ? undefined
          : emittedFilters,
      })),
  };
}
