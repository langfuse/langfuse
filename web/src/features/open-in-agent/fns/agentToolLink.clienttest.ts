import { agentToolLink } from "./agentToolLink";

describe("agentToolLink", () => {
  it.each([
    [
      "cursor",
      "cursor://anysphere.cursor-deeplink/prompt?text=add%2520tracing%2520%2526%2520keys%253F",
    ],
    ["claudeCode", "claude-cli://open?q=add%20tracing%20%26%20keys%3F"],
    ["claudeDesktop", "claude://code/new?q=add%20tracing%20%26%20keys%3F"],
    ["codex", "codex://new?prompt=add%20tracing%20%26%20keys%3F"],
  ] as const)("opens %s with the prompt encoded", (tool, href) => {
    expect(agentToolLink(tool, "add tracing & keys?")).toMatchObject({ href });
  });

  it("says by how much a prompt is too long instead of linking", () => {
    const link = agentToolLink("claudeCode", "x".repeat(1_003));
    expect(link).toMatchObject({ tooLongBy: 3 });
    expect(link).not.toHaveProperty("href");
  });
});
