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

  // S3, GCS and Azure all answer errors with an XML <Error><Code> body, so a body
  // without one came from something between the client and the bucket (proxy, firewall).
  const code = uploadHttpError.match(/<Code>([^<]+)<\/Code>/)?.[1];
  if (!code) return "non_storage_response";

  if (
    code === "AccessDenied" &&
    uploadHttpError.includes("Request has expired")
  )
    return "url_expired";
  // S3 names the signing role, but the endpoint is the client's own VPC endpoint.
  if (uploadHttpError.includes("VPC endpoint policy"))
    return "client_network_policy";
  if (code === "SignatureDoesNotMatch") return "signature_mismatch";

  return "other";
}
