import { z } from "zod/v4";

const GatewayTargetAssignmentInputSchema = z.discriminatedUnion("scope", [
  z.object({ scope: z.literal("ORGANIZATION") }),
  z.object({ scope: z.literal("GROUP"), groupId: z.string().min(1) }),
  z.object({ scope: z.literal("USER"), userId: z.string().min(1) }),
  z.object({ scope: z.literal("API_KEY"), apiKeyId: z.string().min(1) }),
]);

export type GatewayTargetAssignmentInput = z.infer<
  typeof GatewayTargetAssignmentInputSchema
>;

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
