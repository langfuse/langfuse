import { api } from "@/src/utils/api";

type ReportRef = { projectId: string; reportId: string };

export function useReportReader(
  ref: ReportRef,
  documentId?: string,
  revision?: number,
) {
  const view = api.reports.view.useQuery(
    { ...ref, documentId, revision },
    {
      meta: { silentAllErrors: true },
      placeholderData: (previousData, previousQuery) => {
        const previousInput = (
          previousQuery?.queryKey[1] as
            | { input?: ReportRef & { revision?: number } }
            | undefined
        )?.input;
        if (
          previousInput?.projectId === ref.projectId &&
          previousInput.reportId === ref.reportId &&
          previousInput.revision === revision
        ) {
          return previousData;
        }
      },
    },
  );
  const history = api.reports.history.useQuery(ref, {
    meta: { silentAllErrors: true },
  });
  return { view, history };
}
