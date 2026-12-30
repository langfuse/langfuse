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
