import { format, formatDistanceToNow } from "date-fns";

import { isApiKeyExpired } from "@/src/features/apiKeys/helpers/isApiKeyExpired";
import { ApiKeyTwoLineCell } from "@/src/features/apiKeys/components/ApiKeyTwoLineCell";
import { apiKeyDateFormat } from "@/src/features/apiKeys/constants/apiKeyDateFormat";

/** ApiKeyExpirationCell shows when a key expires and how far away that is */
export function ApiKeyExpirationCell({
  expiresAt,
}: {
  expiresAt: Date | null;
}) {
  if (!expiresAt) {
    return <span className="text-muted-foreground">No expiration</span>;
  }
  if (isApiKeyExpired(expiresAt)) {
    return (
      <span className="text-muted-foreground whitespace-nowrap">
        Expired {format(expiresAt, apiKeyDateFormat)}
      </span>
    );
  }
  return (
    <ApiKeyTwoLineCell
      primary={format(expiresAt, apiKeyDateFormat)}
      secondary={formatDistanceToNow(expiresAt, { addSuffix: true })}
    />
  );
}
