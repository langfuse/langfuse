import { buildAgentToolLink } from "./buildAgentToolLink.pure";

describe("buildAgentToolLink", () => {
  it.each([
    [
      "cursor",
      "cursor://anysphere.cursor-deeplink/prompt?text=add%2520tracing%2520%2526%2520keys%253F",
    ],
    ["claudeCode", "claude-cli://open?q=add%20tracing%20%26%20keys%3F"],
    ["claudeDesktop", "claude://code/new?q=add%20tracing%20%26%20keys%3F"],
    ["codex", "codex://new?prompt=add%20tracing%20%26%20keys%3F"],
  ] as const)("opens %s with the prompt encoded", (tool, href) => {
    expect(buildAgentToolLink(tool, "add tracing & keys?")).toMatchObject({
      href,
    });
  });

  it("says a prompt is too long instead of linking", () => {
    const link = buildAgentToolLink("claudeCode", "x".repeat(1_001));
    expect(link).toMatchObject({ isTooLong: true });
    expect(link).not.toHaveProperty("href");
  });

  it("counts Claude Code's prompt in bytes, as the terminal does", () => {
    expect(buildAgentToolLink("claudeCode", "é".repeat(500))).toHaveProperty(
      "href",
    );
    expect(buildAgentToolLink("claudeCode", "é".repeat(501))).toMatchObject({
      isTooLong: true,
    });
  });

  it("counts Cursor's whole link, after its two encodings", () => {
    expect(buildAgentToolLink("cursor", "x".repeat(9_000))).toHaveProperty(
      "href",
    );
    expect(buildAgentToolLink("cursor", "é".repeat(1_000))).toMatchObject({
      isTooLong: true,
    });
  });

  it("counts Claude Desktop's and Codex's prompts in characters", () => {
    expect(
      buildAgentToolLink("claudeDesktop", "é".repeat(14_000)),
    ).toHaveProperty("href");
  });
});
