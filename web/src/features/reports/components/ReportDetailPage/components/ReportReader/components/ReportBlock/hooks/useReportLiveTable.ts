import { api } from "@/src/utils/api";
import { type Snapshot } from "../ConnectedReportBlock";

export function useReportLiveTable(snapshot: Snapshot, blockId: string) {
  return api.reports.liveTable.useQuery(
    { ...snapshot, blockId },
    { enabled: snapshot.readPath === "v4", meta: { silentAllErrors: true } },
  );
}
