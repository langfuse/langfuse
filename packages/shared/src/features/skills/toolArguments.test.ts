import { describe, expect, it } from "vitest";
import {
  getSkillLoadRequestsFromArguments,
  isSkillLoadTool,
} from "./toolArguments";

describe("skill tool names", () => {
  it.each([
    {
      toolName: "load_skill",
      args: { name: "pdf" },
      expected: { skillName: "pdf", filePath: "SKILL.md" },
    },
    {
      toolName: "read_file",
      args: { file_path: "/home/agent/skills/pdf/forms.md" },
      expected: { skillName: "pdf", filePath: "forms.md" },
    },
  ])(
    "treats $toolName like its camelCase form",
    ({ toolName, args, expected }) => {
      expect(isSkillLoadTool(toolName)).toBe(true);
      expect(
        getSkillLoadRequestsFromArguments(toolName, args, ["pdf"]),
      ).toMatchObject([expected]);
    },
  );
});

describe("skill URI reads", () => {
  it.each([
    { catalog: [], path: "skill://pdf", expected: ["pdf", "SKILL.md"] },
    { catalog: [], path: "skill://pdf/", expected: ["pdf", "SKILL.md"] },
    {
      catalog: [],
      path: "skill://pdf/references/tables.md",
      expected: ["pdf", "references/tables.md"],
    },
    {
      catalog: ["pdf"],
      path: "skill://org/pdf/SKILL.md",
      expected: ["pdf", "SKILL.md"],
    },
    {
      catalog: ["org/pdf"],
      path: "skill://org/pdf/references/tables.md",
      expected: ["org/pdf", "references/tables.md"],
    },
    {
      catalog: [],
      path: "skill://org/pdf/SKILL.md",
      expected: ["org", "pdf/SKILL.md"],
    },
    {
      catalog: ["pdf", "org/pdf"],
      path: "skill://org/pdf/references/tables.md",
      expected: ["org/pdf", "references/tables.md"],
    },
    {
      catalog: ["org/pdf", "pdf"],
      path: "skill://org/pdf",
      expected: ["org/pdf", "SKILL.md"],
    },
    {
      catalog: ["langfuse"],
      path: "skill://langfuse/langfuse/",
      expected: ["langfuse", "SKILL.md"],
    },
    {
      catalog: ["langfuse"],
      path: "skill://langfuse/langfuse/SKILL.md",
      expected: ["langfuse", "SKILL.md"],
    },
    {
      catalog: ["langfuse"],
      path: "skill://langfuse/langfuse/references/cli.md",
      expected: ["langfuse", "references/cli.md"],
    },
    {
      catalog: ["langfuse", "langfuse/langfuse"],
      path: "skill://langfuse/langfuse/SKILL.md",
      expected: ["langfuse/langfuse", "SKILL.md"],
    },
    {
      catalog: ["pdf", "reports"],
      path: "skill://pdf/reports/summary.md",
      expected: ["pdf", "reports/summary.md"],
    },
    {
      catalog: ["langfuse"],
      path: "skill://langfuse/references/cli.md",
      expected: ["langfuse", "references/cli.md"],
    },
    { catalog: [], path: "skill://", expected: undefined },
    { catalog: [], path: "skill:///", expected: undefined },
    { catalog: [], path: "skill://pdf/../secret.md", expected: undefined },
  ])("reads $path with catalog $catalog", ({ catalog, path, expected }) => {
    const requests = getSkillLoadRequestsFromArguments(
      "Read",
      { file_path: path },
      catalog,
    );
    expect(
      requests.map(({ skillName, filePath }) => [skillName, filePath]),
    ).toEqual(expected ? [expected] : []);
  });
});
