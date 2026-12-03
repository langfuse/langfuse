import { z } from "zod";
import { InvalidRequestError } from "@langfuse/shared";

const SCIM_PATCH_SCHEMA = "urn:ietf:params:scim:api:messages:2.0:PatchOp";

type ScimPatchOp = "add" | "remove" | "replace";

export type ScimPatchOperation = {
  op: ScimPatchOp;
  path?: string;
  value?: unknown;
};

export type ScimPatchChange = {
  op: ScimPatchOp;
  path: string;
  value?: unknown;
};

const patchRequestSchema = z.object({
  schemas: z.array(z.string()),
  Operations: z.array(
    z.object({
      op: z.string(),
      path: z.string().nullish(),
      value: z.unknown().optional(),
    }),
  ),
});

function scimOp(op: string): ScimPatchOp {
  switch (op.toLowerCase()) {
    case "add":
      return "add";
    case "remove":
      return "remove";
    case "replace":
      return "replace";
    default:
      throw new InvalidRequestError(`Unsupported PATCH op: ${op}`);
  }
}

export function parseScimPatch(body: unknown): ScimPatchOperation[] {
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
  return parsed.data.Operations.map((operation) => ({
    op: scimOp(operation.op),
    // IdPs send `null`, `""` or padded paths for pathless ops.
    path: operation.path?.trim() || undefined,
    value: operation.value,
  }));
}

// `{ value: { active: false } }` becomes one change with path `active`.
export function scimPatchChanges(
  operation: ScimPatchOperation,
): ScimPatchChange[] {
  const { op, path, value } = operation;
  if (path !== undefined) return [{ op, path, value }];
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
  return Object.entries(value).map(([path, value]) => ({ op, path, value }));
}
