import { type PatchMediaBody } from "@/src/features/media/validation";

/**
 * Buckets an SDK-reported object-storage PUT failure into a fixed, low-cardinality
 * group for metric tags. Only `url_expired`, `client_network_policy` and
 * `non_storage_response` are known to be caused by the client's environment;
 * everything else may be a Langfuse-side signing or bucket problem.
 */
export function getMediaUploadErrorGroup({
  uploadHttpStatus,
  uploadHttpError,
}: Pick<PatchMediaBody, "uploadHttpStatus" | "uploadHttpError">) {
  if (uploadHttpStatus === 200 || uploadHttpStatus === 201) return "none";
  if (uploadHttpError === null || uploadHttpError === undefined) return "other";

  // Substring checks, because some clients send a summary instead of the raw XML body.
  if (uploadHttpError.includes("Request has expired")) return "url_expired";
  // S3 names the signing role, but the endpoint is the client's own VPC endpoint.
  if (uploadHttpError.includes("VPC endpoint policy"))
    return "client_network_policy";
  if (uploadHttpError.includes("SignatureDoesNotMatch"))
    return "signature_mismatch";

  // Object storage answers errors with an XML <Error><Code> body. A 4xx that is
  // empty or an HTML page came from a proxy or firewall in front of the client.
  // 5xx stays `other`, since a storage outage can also return a bare gateway page.
  const isClientError = uploadHttpStatus >= 400 && uploadHttpStatus < 500;
  const isEmptyOrHtml =
    uploadHttpError.trim() === "" ||
    /<(!doctype\s+)?html/i.test(uploadHttpError);
  if (isClientError && isEmptyOrHtml) return "non_storage_response";

  return "other";
}
