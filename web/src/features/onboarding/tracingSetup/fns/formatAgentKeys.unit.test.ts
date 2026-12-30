import { formatAgentKeys } from "./formatAgentKeys";

const keys = {
  publicKey: "pk-lf-1",
  secretKey: "sk-lf-2",
  baseUrl: "https://langfuse.example.com",
};

describe("formatAgentKeys", () => {
  it("passes the keys to Claude Code's install command", () => {
    expect(formatAgentKeys("claudeCode", keys).code).toContain(
      "--config LANGFUSE_SECRET_KEY=sk-lf-2",
    );
  });

  it("gives Cursor's setup command the address, which it has no default for", () => {
    expect(formatAgentKeys("cursor", keys).code).toContain(
      "--base-url https://langfuse.example.com --hooks",
    );
  });

  it("writes Codex's file with snake_case keys and enabled, or the plugin stays off", () => {
    expect(JSON.parse(formatAgentKeys("codex", keys).code)).toEqual({
      enabled: true,
      public_key: "pk-lf-1",
      secret_key: "sk-lf-2",
      base_url: "https://langfuse.example.com",
    });
  });

  it.each(["openCode", "pi"] as const)(
    "writes %s's file with camelCase keys",
    (agent) => {
      expect(JSON.parse(formatAgentKeys(agent, keys).code)).toEqual({
        publicKey: "pk-lf-1",
        secretKey: "sk-lf-2",
        baseUrl: "https://langfuse.example.com",
      });
    },
  );
});
