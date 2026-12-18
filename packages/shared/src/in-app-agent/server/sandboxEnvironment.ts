// Keep this file free of imports: the sandbox runtime's Docker e2e test imports
// it by relative path to check every command exists in the sandbox image.

/**
 * Commands the in-app agent's system prompt lists as installed in the sandbox,
 * besides bash and GNU coreutils. Must match
 * `packages/in-app-agent-sandbox-runtime/Dockerfile`.
 */
export const IN_APP_AGENT_SANDBOX_COMMANDS = [
  "find",
  "xargs",
  "sed",
  "grep",
  "awk",
  "jq",
  "rg",
  "python3",
  "node",
] as const;
