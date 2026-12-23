import { isoDateTime } from "@langfuse/shared";
import { z } from "zod/v4";

import { type SystemRole } from "@langfuse/shared/src/db";

import { apiKeyCreationRoleSchema } from "@/src/features/public-api/server/apiKeyCreationRoleSchema";

export const predefinedKeysPairMessage =
  "Both publicKey and secretKey must be provided together when specifying predefined keys";

const apiKeyCreationFields = {
  name: z.string().optional(),
  note: z.string().optional(),
  expiresAt: isoDateTime({ offset: true })
    .transform((value) => new Date(value))
    .refine((value) => value.getTime() > Date.now(), {
      message: "expiresAt must be in the future",
    })
    .nullish(),
};

export const organizationApiKeyCreationSchema = withNoteAlias(
  z.object({
    ...apiKeyCreationFields,
    role: apiKeyCreationRoleSchema("organization"),
  }),
);

export const projectApiKeyCreationSchema = withNoteAlias(
  z
    .object({
      ...apiKeyCreationFields,
      role: apiKeyCreationRoleSchema("project"),
      publicKey: z.string().optional(),
      secretKey: z.string().optional(),
    })
    .refine((input) => Boolean(input.publicKey) === Boolean(input.secretKey), {
      message: predefinedKeysPairMessage,
    }),
);

/** withNoteAlias rejects a body with both name and its deprecated note alias, then folds note into name. */
function withNoteAlias<T extends { name?: string; note?: string }>(
  schema: z.ZodType<T>,
) {
  return schema
    .refine((input) => input.name === undefined || input.note === undefined, {
      message: "Provide either name or note, not both",
    })
    .transform(({ note, ...input }) => ({
      ...input,
      name: input.name ?? note,
    }));
}

/** apiKeyToResponse exposes the name alias and a role when exactly one is assigned. */
export function apiKeyToResponse<
  T extends {
    note: string | null;
    roleAssignments: { systemRole: SystemRole }[];
  },
>({ roleAssignments, ...apiKey }: T) {
  return {
    ...apiKey,
    name: apiKey.note,
    role:
      roleAssignments.length === 1
        ? (roleAssignments[0]?.systemRole ?? null)
        : null,
  };
}
