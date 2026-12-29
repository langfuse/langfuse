import { describe, expect, it } from "vitest";
import {
  getSkillLoadRequestsFromArguments,
  isSkillLoadTool,
  parseSkillToolArguments,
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

describe("Gemini CLI activate_skill", () => {
  it("loads the skill named by the name argument", () => {
    expect(isSkillLoadTool("activate_skill")).toBe(true);
    expect(
      getSkillLoadRequestsFromArguments("activate_skill", { name: "pdf" }, []),
    ).toMatchObject([{ skillName: "pdf", filePath: "SKILL.md" }]);
  });

  it("reads the skill name from a serialized Gemini CLI tool request", () => {
    const args = parseSkillToolArguments(
      JSON.stringify({
        callId: "call-1",
        name: "activate_skill",
        args: { name: "pdf", version: 2 },
        isClientInitiated: false,
        prompt_id: "prompt-1",
      }),
    );
    if (args === undefined) throw new Error("Expected parsed tool arguments");
    expect(
      getSkillLoadRequestsFromArguments("activate_skill", args, []),
    ).toEqual([{ skillName: "pdf", filePath: "SKILL.md", version: 2 }]);
  });

  it.each([[{}], [{ name: 1 }], [null], [[]], ["pdf"]])(
    "records nothing for a Gemini CLI tool request with invalid nested arguments %j",
    (nested) => {
      expect(
        getSkillLoadRequestsFromArguments(
          "activate_skill",
          { callId: "call-1", name: "activate_skill", args: nested },
          [],
        ),
      ).toEqual([]);
    },
  );

  it("preserves direct activate_skill arguments", () => {
    expect(
      getSkillLoadRequestsFromArguments(
        "activate_skill",
        { name: "activate_skill" },
        [],
      ),
    ).toMatchObject([{ skillName: "activate_skill", filePath: "SKILL.md" }]);
    expect(
      getSkillLoadRequestsFromArguments("activate_skill", { skill: "pdf" }, []),
    ).toMatchObject([{ skillName: "pdf", filePath: "SKILL.md" }]);
  });
});
