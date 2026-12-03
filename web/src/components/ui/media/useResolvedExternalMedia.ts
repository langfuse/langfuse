import { useState } from "react";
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

/**
 * Resolves media for an inline preview, which stays mounted. While a renewal
 * is in flight it keeps returning the URL already on screen, so a playing or
 * expanded preview is not torn down. The element has loaded from that URL, so
 * it keeps working even once expired; a view with nothing on screen yet still
 * waits on `loading`, because it would fail to load from an expired URL.
 */
export function useInlineExternalMedia(descriptor: S3MediaDescriptor) {
  const media = useResolvedExternalMedia(descriptor, { enabled: true });
  const [shown, setShown] = useState<ShownMedia>();

  const nextShown = getShownMedia(media, descriptor.uri, shown);
  if (nextShown?.url !== shown?.url || nextShown?.uri !== shown?.uri) {
    setShown(nextShown);
  }

  if (media.status === "loading" && shown?.uri === descriptor.uri) {
    return {
      ...media,
      status: "ready" as const,
      url: shown.url,
      contentLength: shown.contentLength,
    };
  }
  return media;
}

function getShownMedia(
  media: ReturnType<typeof useResolvedExternalMedia>,
  uri: string,
  shown: ShownMedia | undefined,
): ShownMedia | undefined {
  if (media.status === "ready" && media.url) {
    return { uri, url: media.url, contentLength: media.contentLength };
  }
  // Only a renewal in flight keeps what is on screen; an error or a missing
  // URL replaces the preview, so a later fetch must not revive the old URL.
  return media.status === "loading" ? shown : undefined;
}

type S3MediaDescriptor = Extract<MediaDescriptor, { kind: "s3" }>;

type ShownMedia = { uri: string; url: string; contentLength?: number };
