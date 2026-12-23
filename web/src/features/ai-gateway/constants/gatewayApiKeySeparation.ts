import { type SystemRole } from "@langfuse/shared/src/db";

/**
 * Gateway keys are created and listed only on the AI Gateway settings page.
 * Set to false to offer and list them in organization API keys again. The
 * public API still accepts and returns them either way.
 */
export const SEPARATE_GATEWAY_API_KEYS = true;

export const GATEWAY_ROLE: SystemRole = "AI_GATEWAY_INFERENCE";

/** Existing gateway keys minted before AI_GATEWAY_INFERENCE keep the AI_GATEWAY assignment. */
export const GATEWAY_KEY_ROLES: SystemRole[] = [GATEWAY_ROLE, "AI_GATEWAY"];
