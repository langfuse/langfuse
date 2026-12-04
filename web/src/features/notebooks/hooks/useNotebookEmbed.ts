import { api } from "@/src/utils/api";
import { type Snapshot } from "../NotebookBlocks/ConnectedNotebookBlocks";

export function useNotebookEmbed(snapshot: Snapshot, blockId: string) {
  return api.notebooks.embed.useQuery(
    { ...snapshot, blockId },
    { meta: { silentAllErrors: true } },
  );
}
