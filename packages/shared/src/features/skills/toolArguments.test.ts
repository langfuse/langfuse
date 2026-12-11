import { describe, expect, it } from "vitest";
import {
  getSkillLoadRequestsFromArguments,
  isSkillLoadTool,
} from "./toolArguments";

describe("snake_case skill tool names", () => {
  it.each([
    ["load_skill", { name: "alpha" }, { filePath: "SKILL.md" }],
    [
      "read_file",
      { file_path: "/skills/alpha/guide.md" },
      { filePath: "guide.md", sourcePath: "/skills/alpha/guide.md" },
    ],
  ] as const)(
    "recognizes %s and extracts its resource",
    (name, args, resource) => {
      expect(isSkillLoadTool(name)).toBe(true);
      expect(
        getSkillLoadRequestsFromArguments(name, args, ["alpha"]),
      ).toMatchObject([{ skillName: "alpha", ...resource }]);
    },
  );

  it("does not treat unrelated read_file paths as skill resources", () => {
    expect(
      getSkillLoadRequestsFromArguments(
        "read_file",
        { file_path: "/workspace/alpha/guide.md" },
        ["alpha"],
      ),
    ).toEqual([]);
  });
});
