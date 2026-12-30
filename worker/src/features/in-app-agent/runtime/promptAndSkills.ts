import { env as sharedEnv } from "@langfuse/shared/src/env";
import { env } from "../../../env";
import { getInAppAgentPromptClient } from "./promptClient";
import { InAppAgentSkillSource } from "./skills/skill-source";

export function getInAppAgentPromptAndSkills(signal: AbortSignal) {
  const useLocalPrompt =
    env.NODE_ENV === "development" || !env.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION;
  return {
    useLocalPrompt,
    skillSource: new InAppAgentSkillSource({
      tag: env.LANGFUSE_IN_APP_AGENT_SKILLS_TAG,
      baseUrl: sharedEnv.LANGFUSE_AI_FEATURES_HOST,
      publicKey: sharedEnv.LANGFUSE_AI_FEATURES_PUBLIC_KEY,
      secretKey: sharedEnv.LANGFUSE_AI_FEATURES_SECRET_KEY,
      signal,
    }),
    ...(useLocalPrompt ? {} : { langfuseClient: getInAppAgentPromptClient() }),
  };
}
