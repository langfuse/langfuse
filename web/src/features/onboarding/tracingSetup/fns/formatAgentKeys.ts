import type { CodeBlock, CodingAgent, KeyValues } from "../types";

const json = (value: Record<string, unknown>) => JSON.stringify(value, null, 2);

/** formatAgentKeys puts the keys in the form the coding agent's plugin reads: its install command, setup command or settings file. */
export function formatAgentKeys(
  agent: CodingAgent,
  keys: KeyValues,
): CodeBlock {
  switch (agent) {
    case "claudeCode":
      return {
        language: "bash",
        code: [
          "claude plugin install langfuse-observability@langfuse-observability \\",
          `  --config LANGFUSE_PUBLIC_KEY=${keys.publicKey} \\`,
          `  --config LANGFUSE_SECRET_KEY=${keys.secretKey} \\`,
          `  --config LANGFUSE_BASE_URL=${keys.baseUrl}`,
        ].join("\n"),
      };
    case "cursor":
      return {
        language: "bash",
        code: [
          "langfuse-cursor-hook setup \\",
          `  --public-key ${keys.publicKey} \\`,
          `  --secret-key ${keys.secretKey} \\`,
          `  --base-url ${keys.baseUrl} --hooks`,
        ].join("\n"),
      };
    case "codex":
      return {
        language: "json",
        code: json({
          enabled: true,
          public_key: keys.publicKey,
          secret_key: keys.secretKey,
          base_url: keys.baseUrl,
        }),
      };
    case "openCode":
    case "pi":
      return {
        language: "json",
        code: json({
          publicKey: keys.publicKey,
          secretKey: keys.secretKey,
          baseUrl: keys.baseUrl,
        }),
      };
  }
}
