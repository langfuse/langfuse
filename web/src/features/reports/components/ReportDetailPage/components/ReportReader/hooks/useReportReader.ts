import { api } from "@/src/utils/api";

type ReportRef = { projectId: string; reportId: string };

export function useReportReader(
  ref: ReportRef,
  documentId?: string,
  revision?: number,
) {
  const view = api.reports.view.useQuery(
    { ...ref, documentId, revision },
    { meta: { silentAllErrors: true } },
  );
  const history = api.reports.history.useQuery(ref, {
    meta: { silentAllErrors: true },
  });
  return { view, history };
}
