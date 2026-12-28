/* eslint-disable @repo/export-rules */
import { type SystemRole } from "@langfuse/shared/src/db";

import { apiKeyRoleDisplay } from "@/src/features/apiKeys/fns/apiKeyRoleDisplay";

const ONBOARDING_API_KEY_NAME = "onboarding-setup-key";
const ONBOARDING_API_KEY_ROLE: SystemRole = "MEMBER";

/** onboardingApiKeyCreateInput is the one-click onboarding key: a never-expiring Developer key. */
export function onboardingApiKeyCreateInput(projectId: string): {
  projectId: string;
  name: string;
  role: SystemRole;
} {
  return {
    projectId,
    name: ONBOARDING_API_KEY_NAME,
    role: ONBOARDING_API_KEY_ROLE,
  };
}

type OnboardingApiKeyHint = {
  sentence: string;
  tooltip: { label: string; text: string };
  roleName: string;
};

/** onboardingApiKeyHint is the setup sentence, permissions tooltip and role name for the key onboardingApiKeyCreateInput creates. */
export function onboardingApiKeyHint(): OnboardingApiKeyHint {
  const developer = apiKeyRoleDisplay(ONBOARDING_API_KEY_ROLE);
  return {
    sentence: `Create a ${developer.name} key to set you up.`,
    tooltip: {
      label: "What the key can do",
      text: `${developer.description} Cannot manage API keys or members. Never expires.`,
    },
    roleName: developer.name,
  };
}
