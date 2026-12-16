import type { SkillSource } from "@mastra/core/workspace";
import { InAppAgentSkillSource, filterSkillSource } from "./skill-source";

const SKILL_TOOL_GATES: ReadonlyArray<{
  name: string;
  isAvailable: (tools: Record<string, unknown>) => boolean;
}> = [
  {
    name: "reports",
    isAvailable: (tools) => Object.hasOwn(tools, "langfuse_patchReportDraft"),
  },
];

export { InAppAgentSkillSource };

export function resolveRuntimeSkillSource(params: {
  baseSkillSource: SkillSource;
  tools: Record<string, unknown>;
}): SkillSource {
  const hiddenNames = new Set<string>();

  for (const gate of SKILL_TOOL_GATES) {
    if (!gate.isAvailable(params.tools)) {
      hiddenNames.add(gate.name);
    }
  }

  return hiddenNames.size > 0
    ? filterSkillSource(
        params.baseSkillSource,
        (skillName) => !hiddenNames.has(skillName),
      )
    : params.baseSkillSource;
}
