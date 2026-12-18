import { api } from "@/src/utils/api";
import { type MediaDescriptor } from "@/src/components/ui/media/mediaUtils";

type UrlMediaDescriptor = Extract<MediaDescriptor, { kind: "url" }>;

/**
 * Validates an external media URL on the server before the browser fetches it,
 * so untrusted trace payloads cannot point previews at private or plain-http
 * hosts. The URL is only handed out once it is known to be safe.
 */
export function useValidatedMediaUrl(
  descriptor: UrlMediaDescriptor,
  { enabled }: { enabled: boolean },
) {
  const query = api.utilities.validateMediaUrl.useQuery(
    { url: descriptor.src, contentType: descriptor.contentType },
    { enabled, retry: false, meta: { silentAllErrors: true } },
  );

  const hasFailed = query.isError || query.data?.isValid === false;
  // A failure may be transient (timeout, network), so reopening the peek
  // validates again instead of keeping the error.
  const refreshIfNeeded = async () => {
    if (hasFailed) await query.refetch();
  };

  if (query.data?.isValid) {
    return { status: "ready" as const, url: descriptor.src, refreshIfNeeded };
  }
  if (hasFailed && !query.isFetching) {
    return { status: "error" as const, url: undefined, refreshIfNeeded };
  }
  return {
    status: enabled ? ("loading" as const) : ("idle" as const),
    url: undefined,
    refreshIfNeeded,
  };
}
