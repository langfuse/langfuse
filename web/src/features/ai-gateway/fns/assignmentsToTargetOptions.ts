import { KeyRound, User, Users } from "@langfuse/icons";

import type { AsyncAutocompleteOption } from "@/src/components/AsyncAutocompleteInput/AsyncAutocompleteInput";
import {
  API_KEY_TARGET_PREFIX,
  EVERYONE_TARGET_OPTION,
  GROUP_TARGET_PREFIX,
  USER_TARGET_PREFIX,
} from "@/src/features/ai-gateway/constants/guardrailTargetConstants";
import { assertUnreachable } from "@/src/utils/types";

type GatewayTargetAssignment =
  | { scope: "ORGANIZATION" }
  | { scope: "GROUP"; groupId: string | null; label: string | null }
  | {
      scope: "USER";
      userId: string | null;
      label: string | null;
      secondaryLabel?: string | null;
      email?: string | null;
    }
  | { scope: "API_KEY"; apiKeyId: string | null; label: string | null };

export function assignmentsToTargetOptions(
  assignments: readonly GatewayTargetAssignment[],
  options?: { everyoneLabel?: string },
): AsyncAutocompleteOption[] {
  return assignments.flatMap((assignment) => {
    switch (assignment.scope) {
      case "ORGANIZATION":
        return [
          options?.everyoneLabel
            ? { ...EVERYONE_TARGET_OPTION, label: options.everyoneLabel }
            : EVERYONE_TARGET_OPTION,
        ];
      case "GROUP":
        if (assignment.groupId === null) return [];
        return [
          {
            value: `${GROUP_TARGET_PREFIX}${assignment.groupId}`,
            label: assignment.label ?? assignment.groupId,
            icon: Users,
          },
        ];
      case "USER":
        if (assignment.userId === null) return [];
        return [
          {
            value: `${USER_TARGET_PREFIX}${assignment.userId}`,
            label: assignment.label ?? assignment.userId,
            secondaryLabel:
              assignment.secondaryLabel ?? assignment.email ?? undefined,
            icon: User,
          },
        ];
      case "API_KEY":
        if (assignment.apiKeyId === null) return [];
        return [
          {
            value: `${API_KEY_TARGET_PREFIX}${assignment.apiKeyId}`,
            label: assignment.label ?? assignment.apiKeyId,
            icon: KeyRound,
          },
        ];
      default:
        return assertUnreachable(assignment);
    }
  });
}
