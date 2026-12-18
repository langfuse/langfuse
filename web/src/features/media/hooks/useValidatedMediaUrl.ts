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
    { enabled, retry: false },
  );

  if (query.data?.isValid) {
    return { status: "ready" as const, url: descriptor.src };
  }
  if (query.data || query.isError) {
    return { status: "error" as const, url: undefined };
  }
  return {
    status: enabled ? ("loading" as const) : ("idle" as const),
    url: undefined,
  };
}
