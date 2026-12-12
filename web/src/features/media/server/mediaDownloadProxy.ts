import { env } from "@/src/env.mjs";
import { getSafeRedirectPath } from "@/src/utils/redirect";
import {
  attachmentContentDisposition,
  isSafeInlineMediaType,
} from "@langfuse/shared/src/server";

/**
 * With LANGFUSE_S3_MEDIA_DOWNLOAD_PROXY_ENABLED, the UI loads media from a
 * same-origin route that streams the object from storage, instead of from a
 * presigned URL. This is for self-hosted deployments where browsers cannot
 * reach the storage endpoint.
 */
export function isMediaDownloadProxyEnabled(): boolean {
  return env.LANGFUSE_S3_MEDIA_DOWNLOAD_PROXY_ENABLED === "true";
}

/** Path of the route that streams a media object, including the base path. */
export function getMediaProxyPath(projectId: string, mediaId: string): string {
  return getSafeRedirectPath(
    `/api/project/${encodeURIComponent(projectId)}/media/${encodeURIComponent(mediaId)}`,
  );
}

/**
 * Response headers for a proxied media object. Same rule as
 * `getMediaDownloadUrl`: types outside the safe-inline allowlist (e.g. HTML,
 * SVG, XML, JavaScript) are served as attachments, and additionally sandboxed,
 * because the proxy serves them from the application origin.
 */
export function getMediaProxyResponseHeaders(params: {
  contentType: string;
  bucketPath: string;
}): Record<string, string> {
  const headers: Record<string, string> = {
    "Content-Type": params.contentType,
    "X-Content-Type-Options": "nosniff",
  };
  if (!isSafeInlineMediaType(params.contentType)) {
    const fileName = params.bucketPath.split("/").pop() || "media";
    headers["Content-Disposition"] = attachmentContentDisposition(fileName);
    headers["Content-Security-Policy"] = "sandbox; default-src 'none'";
  }
  return headers;
}
