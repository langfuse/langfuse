import { api } from "@/src/utils/api";
import useProjectIdFromURL from "@/src/hooks/useProjectIdFromURL";
import { getSignedUrlState } from "@/src/features/media/fns/getSignedUrlState";
import { type MediaDescriptor } from "./mediaUtils";

const STALE_TIME_MS = 4 * 60 * 1000;
// Floor for an overdue renewal, e.g. one skipped while the tab was hidden;
// focus refetches it sooner, so this only stops the interval from spinning.
const MIN_RENEWAL_INTERVAL_MS = 30_000;

export function useResolvedExternalMedia(
  descriptor: S3MediaDescriptor,
  { enabled }: { enabled: boolean },
) {
  const projectId = useProjectIdFromURL();
  const query = api.media.resolveExternalMedia.useQuery(
    { projectId: projectId ?? "", uri: descriptor.uri },
    {
      enabled: enabled && Boolean(projectId),
      retry: false,
      meta: { silentHttpCodes: [404] },
      refetchOnWindowFocus: true,
      refetchOnMount: true,
      refetchOnReconnect: false,
      staleTime: STALE_TIME_MS,
      // Renew the signed URL when it turns stale, while it is still usable, so
      // an inline preview (which has no peek to renew it on open) never
      // re-renders without one.
      refetchInterval: ({ state }) => {
        if (state.status === "error" || !state.data?.url) return false;
        return Math.max(
          MIN_RENEWAL_INTERVAL_MS,
          state.dataUpdatedAt + STALE_TIME_MS - Date.now(),
        );
      },
    },
  );

  return getSignedUrlState(query, { enabled, projectId });
}

type S3MediaDescriptor = Extract<MediaDescriptor, { kind: "s3" }>;
