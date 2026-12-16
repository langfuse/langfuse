import type { SkillSource } from "@mastra/core/workspace";
import { INTERNAL_REPORTS_SKILL, type InternalSkill } from "./reportsSkill";
import {
  InAppAgentSkillSource,
  filterSkillSource,
  withInternalSkills,
} from "./skill-source";

const INTERNAL_SKILLS: readonly InternalSkill[] = [INTERNAL_REPORTS_SKILL];

export { InAppAgentSkillSource };

export function resolveRuntimeSkillSource(params: {
  baseSkillSource: SkillSource;
  tools: Record<string, unknown>;
}): SkillSource {
  const enabled: InternalSkill[] = [];
  const hiddenNames = new Set<string>();

  for (const skill of INTERNAL_SKILLS) {
    if (skill.isAvailable(params.tools)) {
      enabled.push(skill);
    } else {
      hiddenNames.add(skill.name);
    }
  }

  const filtered =
    hiddenNames.size > 0
      ? filterSkillSource(
          params.baseSkillSource,
          (skillName) => !hiddenNames.has(skillName),
        )
      : params.baseSkillSource;

  return enabled.length > 0 ? withInternalSkills(filtered, enabled) : filtered;
}
