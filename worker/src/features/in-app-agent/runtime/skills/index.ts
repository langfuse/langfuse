import type { SkillSource } from "@mastra/core/workspace";
import { isInAppAgentSkillAvailable } from "@langfuse/shared/in-app-agent";
import { InAppAgentSkillSource, filterSkillSource } from "./skill-source";

export { InAppAgentSkillSource };

export function resolveRuntimeSkillSource(params: {
  baseSkillSource: SkillSource;
  tools: Record<string, unknown>;
}): SkillSource {
  return filterSkillSource(params.baseSkillSource, (skillName) =>
    isInAppAgentSkillAvailable(skillName, params.tools),
  );
}
