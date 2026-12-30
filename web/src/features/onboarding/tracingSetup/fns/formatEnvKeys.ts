import type { CodeBlock, KeyValues } from "../types";

/** formatEnvKeys is the three environment variables every SDK and plugin reads. */
export function formatEnvKeys(keys: KeyValues): CodeBlock {
  return {
    language: "bash",
    code: [
      `LANGFUSE_SECRET_KEY="${keys.secretKey}"`,
      `LANGFUSE_PUBLIC_KEY="${keys.publicKey}"`,
      `LANGFUSE_BASE_URL="${keys.baseUrl}"`,
    ].join("\n"),
  };
}
