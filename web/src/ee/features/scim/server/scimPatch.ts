import { z } from "zod";
import { InvalidRequestError } from "@langfuse/shared";

const SCIM_PATCH_SCHEMA = "urn:ietf:params:scim:api:messages:2.0:PatchOp";

export type ScimPatchChange = {
  op: "add" | "remove" | "replace";
  path: string;
  value?: unknown;
  pathless: boolean;
};

const patchRequestSchema = z.object({
  schemas: z.array(z.string()),
  Operations: z.array(
    z.object({
      // Entra sends `Replace` and `Add`.
      op: z
        .string()
        .toLowerCase()
        .pipe(z.enum(["add", "remove", "replace"])),
      path: z.string().nullish(),
      value: z.unknown().optional(),
    }),
  ),
});

// A pathless op (`{ value: { active: false } }`) becomes one change per key.
export function parseScimPatch(body: unknown): ScimPatchChange[] {
  const parsed = patchRequestSchema.safeParse(body);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new InvalidRequestError(
      `Invalid PATCH request: '${issue.path.join(".")}' ${issue.message}`,
    );
  }
  if (!parsed.data.schemas.includes(SCIM_PATCH_SCHEMA)) {
    throw new InvalidRequestError(
      `Request body must include 'schemas' with '${SCIM_PATCH_SCHEMA}'.`,
    );
  }
  return parsed.data.Operations.flatMap(
    ({ op, path, value }): ScimPatchChange[] => {
      // IdPs send `null`, `""` or padded paths for pathless ops.
      const trimmed = path?.trim();
      if (trimmed) return [{ op, path: trimmed, value, pathless: false }];
      if (
        op === "remove" ||
        value === null ||
        typeof value !== "object" ||
        Array.isArray(value)
      ) {
        throw new InvalidRequestError(
          "A PATCH op without a path needs an object value",
        );
      }
      return Object.entries(value).map(([path, value]) => ({
        op,
        path,
        value,
        pathless: true,
      }));
    },
  );
}
