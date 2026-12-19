import { z } from "zod/v4";

import type { AsyncAutocompleteOption } from "@/src/components/AsyncAutocompleteInput/AsyncAutocompleteInput";

const GatewayTargetAssignmentInputSchema = z.discriminatedUnion("scope", [
  z.object({ scope: z.literal("ORGANIZATION") }),
  z.object({ scope: z.literal("GROUP"), groupId: z.string().min(1) }),
  z.object({ scope: z.literal("USER"), userId: z.string().min(1) }),
  z.object({ scope: z.literal("API_KEY"), apiKeyId: z.string().min(1) }),
]);

export type GatewayTargetAssignmentInput = z.infer<
  typeof GatewayTargetAssignmentInputSchema
>;

export type GatewayTargetAssignment =
  | { id: string; scope: "ORGANIZATION"; label: string }
  | {
      id: string;
      scope: "GROUP";
      groupId: string | null;
      label: string | null;
    }
  | {
      id: string;
      scope: "USER";
      userId: string | null;
      label: string | null;
      email: string | null;
    }
  | {
      id: string;
      scope: "API_KEY";
      apiKeyId: string | null;
      label: string | null;
    };

/** Shared assignment array schema enforcing non-empty targets and Everyone mutual exclusivity. */
export function createGatewayTargetAssignmentsInputSchema(params: {
  emptyMessage: string;
  maxTargets?: number;
}) {
  const base = z
    .array(GatewayTargetAssignmentInputSchema)
    .min(1, params.emptyMessage);
  const bounded =
    params.maxTargets !== undefined
      ? base.max(
          params.maxTargets,
          `Select at most ${params.maxTargets} targets`,
        )
      : base;
  return bounded.refine(
    (assignments) =>
      assignments.length === 1 ||
      assignments.every((assignment) => assignment.scope !== "ORGANIZATION"),
    "Everyone cannot be combined with specific groups, users, or API keys",
  );
}

/** Form-side "Applies to" target-selection schema for react-hook-form `zodResolver`. */
export function createGatewayTargetsFormSchema(params: {
  emptyMessage: string;
  maxTargets: number;
}) {
  return z
    .array(z.custom<AsyncAutocompleteOption>())
    .min(1, params.emptyMessage)
    .max(params.maxTargets, `Select at most ${params.maxTargets} targets`);
}
