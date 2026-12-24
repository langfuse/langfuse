import { type ApiKeyListRow } from "@/src/features/apiKeys/server/listApiKeys";

/** toLegacyApiKeyRow is a listed key in the shape the per-page API key lists return */
export function toLegacyApiKeyRow({
  id,
  createdAt,
  expiresAt,
  lastUsedAt,
  name,
  publicKey,
  displaySecretKey,
  createdByUser,
  createdByApiKey,
  role,
}: ApiKeyListRow) {
  return {
    id,
    createdAt,
    expiresAt,
    lastUsedAt,
    name,
    /** @deprecated Use name instead. */
    note: name,
    publicKey,
    displaySecretKey,
    createdByUser,
    createdByApiKey,
    role,
  };
}
