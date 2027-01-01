import { secretKeyPrefix } from "@langfuse/shared";

/** maskSecretKey shows a secret key the way the key tables do, keeping only its last four characters */
export function maskSecretKey(secretKey: string): string {
  return `${secretKeyPrefix}...${secretKey.slice(-4)}`;
}
