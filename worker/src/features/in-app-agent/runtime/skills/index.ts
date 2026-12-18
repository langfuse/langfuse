import type { SkillSource } from "@mastra/core/workspace";
import { isInAppAgentSkillAvailable } from "@langfuse/shared/in-app-agent";
import { filterSkillSource } from "./skill-source";

export function resolveRuntimeSkillSource(params: {
  baseSkillSource: SkillSource;
  tools: Record<string, unknown>;
}): SkillSource {
  return filterSkillSource(params.baseSkillSource, (skillName) =>
    isInAppAgentSkillAvailable(skillName, params.tools),
  );
}
