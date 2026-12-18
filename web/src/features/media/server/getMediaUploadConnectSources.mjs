// A host made only of DNS labels (letters, digits, inner hyphens). WHATWG URL
// parsing alone accepts hosts such as `*.example.com` or `a;b.example.com`,
// which would widen or break the Content-Security-Policy they are written into.
const STRICT_HOSTNAME =
  /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*$/;

/**
 * Exact origins the browser PUTs dataset media to, derived only from the
 * server's media upload configuration. Invalid values yield no origin.
 *
 * With virtual-hosted addressing (the default unless path style is forced),
 * presigned URLs target `<bucket>.<endpoint host>`, so that origin is allowed
 * too. The S3 SDK falls back to path style for IP endpoints and bucket names
 * that are not DNS labels; those yield no bucket origin.
 *
 * @param {{ endpoint?: string; bucket?: string; forcePathStyle?: string }} config
 * @returns {string[]}
 */
export function getMediaUploadConnectSources({
  endpoint,
  bucket,
  forcePathStyle,
}) {
  const endpointUrl = parseStrictUrl(endpoint);
  if (!endpointUrl) return [];
  if (forcePathStyle === "true" || !bucket) return [endpointUrl.origin];

  const bucketUrl = parseStrictUrl(
    `${endpointUrl.protocol}//${bucket}.${endpointUrl.host}`,
  );
  if (bucketUrl?.hostname !== `${bucket}.${endpointUrl.hostname}`) {
    return [endpointUrl.origin];
  }
  return [endpointUrl.origin, bucketUrl.origin];
}

/**
 * @param {string | undefined} value
 * @returns {URL | undefined}
 */
function parseStrictUrl(value) {
  if (!value) return undefined;
  let url;
  try {
    url = new URL(value);
  } catch {
    return undefined;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return undefined;
  if (!STRICT_HOSTNAME.test(url.hostname)) return undefined;
  return url;
}
