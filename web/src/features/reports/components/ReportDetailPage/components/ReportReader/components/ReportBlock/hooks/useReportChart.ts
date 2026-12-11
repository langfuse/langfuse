import { api } from "@/src/utils/api";
import { type Snapshot } from "../ConnectedReportBlock";

export function useReportChart(snapshot: Snapshot, blockId: string) {
  return api.reports.chart.useQuery(
    { ...snapshot, blockId },
    { enabled: snapshot.readPath === "v4", meta: { silentAllErrors: true } },
  );
}
