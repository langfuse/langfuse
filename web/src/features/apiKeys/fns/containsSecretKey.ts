import { secretKeyPrefix } from "@langfuse/shared";

const secretKeyPattern = new RegExp(`${secretKeyPrefix}[A-Za-z0-9_-]+`);

/** containsSecretKey reports whether text holds a Langfuse secret key */
export function containsSecretKey(text: string): boolean {
  return secretKeyPattern.test(text);
}
