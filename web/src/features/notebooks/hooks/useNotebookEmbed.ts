import { api } from "@/src/utils/api";
import { type Snapshot } from "../components/NotebookLiveBlock/ConnectedNotebookBlock";

export function useNotebookEmbed(snapshot: Snapshot, blockId: string) {
  return api.notebooks.embed.useQuery(
    { ...snapshot, blockId },
    { meta: { silentAllErrors: true } },
  );
}
