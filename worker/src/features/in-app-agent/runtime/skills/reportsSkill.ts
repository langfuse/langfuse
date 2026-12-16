import { readFileSync } from "node:fs";
import { resolve } from "node:path";

export type InternalSkill = {
  readonly name: string;
  readonly files: Readonly<Record<string, string>>;
  readonly isAvailable: (tools: Record<string, unknown>) => boolean;
};

const REPORTS_SKILL_MD = readFileSync(
  resolve(__dirname, "reports/SKILL.md"),
  "utf8",
);

export const INTERNAL_REPORTS_SKILL: InternalSkill = {
  name: "reports",
  isAvailable: (tools) => Object.hasOwn(tools, "langfuse_patchReportDraft"),
  files: {
    "SKILL.md": REPORTS_SKILL_MD,
  },
};
