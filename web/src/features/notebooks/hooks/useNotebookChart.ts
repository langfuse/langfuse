import { api } from "@/src/utils/api";
import { type Snapshot } from "../components/NotebookLiveBlock/ConnectedNotebookBlock";

export function useNotebookChart(snapshot: Snapshot, blockId: string) {
  return api.notebooks.chart.useQuery(
    { ...snapshot, blockId },
    { enabled: snapshot.readPath === "v4", meta: { silentAllErrors: true } },
  );
}
