import { api } from "@/src/utils/api";
import { type Snapshot } from "../components/NotebookLiveBlock/ConnectedNotebookBlock";

export function useNotebookLiveTable(snapshot: Snapshot, blockId: string) {
  return api.notebooks.liveTable.useQuery(
    { ...snapshot, blockId },
    { enabled: snapshot.readPath === "v4", meta: { silentAllErrors: true } },
  );
}
