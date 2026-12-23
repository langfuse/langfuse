import { type ResolvedReadPath } from "@/src/features/events/hooks/useReadPath";
import { api } from "@/src/utils/api";

type ReportRef = { projectId: string; reportId: string };

export function useReportReader(
  ref: ReportRef,
  documentId?: string,
  revision?: number,
  readPath?: ResolvedReadPath,
) {
  const view = api.reports.view.useQuery(
    { ...ref, documentId, revision, readPath },
    {
      meta: { silentAllErrors: true },
      placeholderData: (previousData, previousQuery) => {
        const previousInput = (
          previousQuery?.queryKey[1] as
            | {
                input?: ReportRef & {
                  revision?: number;
                  readPath?: ResolvedReadPath;
                };
              }
            | undefined
        )?.input;
        if (
          previousInput?.projectId === ref.projectId &&
          previousInput.reportId === ref.reportId &&
          previousInput.revision === revision &&
          previousInput.readPath === readPath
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
