import { secretKeyPrefix } from "@langfuse/shared";

const maskedSecretKeyPattern = new RegExp(
  `${secretKeyPrefix}\\.\\.\\.[A-Za-z0-9_-]{4}`,
  "g",
);

/** toServerSearchQuery swaps each masked secret key in the search for the public key it was resolved to */
export function toServerSearchQuery(
  query: string | null,
  publicKeys: ReadonlyMap<string, string>,
): string | null {
  if (query === null) return null;
  const serverQuery = query
    .replace(maskedSecretKeyPattern, (masked) => publicKeys.get(masked) ?? "")
    .replace(/ {2,}/g, " ")
    .trim();
  if (serverQuery === "") return null;
  return serverQuery;
}
