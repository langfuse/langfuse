import type { ApiKeys } from "../types";

/** What the key blocks show before this visit has made keys: the project id is already the public key. */
export function placeholderKeys(projectId: string): ApiKeys {
  return { publicKey: projectId, secretKey: "sk-lf-…" };
}

/** The secret a template asks for when the key was made earlier: the setup never sees an old key's secret. No angle
 * brackets or spaces, so a pasted command still parses in a shell before it's filled in. */
export const SAVED_SECRET_PLACEHOLDER = "sk-lf-YOUR_SECRET_KEY";
