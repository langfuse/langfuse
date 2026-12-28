import { eventsTableCols } from "@langfuse/shared";

/** Filter names that need more context than the table's column header gives. */
const filterNameOverrides: Record<string, string> = {
  id: "Observation ID",
  name: "Observation Name",
  providedModelName: "Model",
  experimentDatasetId: "Experiment Dataset",
  toolNames: "Tool Names (Available)",
  calledToolNames: "Tool Names (Called)",
  skillNamesAvailable: "Skill Names (Available)",
  skillsNamesLoaded: "Skill Names (Loaded)",
};

/**
 * The name of an events filter field. The Tracing sidebar and search bar read
 * it from here, and dashboards use the same names.
 */
export function getEventsFilterName(id: string): string {
  const name =
    filterNameOverrides[id] ??
    eventsTableCols.find((column) => column.id === id)?.name;
  if (!name) throw new Error(`Column ${id} not found in eventsTableCols`);
  return name;
}
