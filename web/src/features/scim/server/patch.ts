import { z } from "zod";
import { InvalidRequestError } from "@langfuse/shared";

const SCIM_PATCH_SCHEMA = "urn:ietf:params:scim:api:messages:2.0:PatchOp";

export type ScimPatchOp = "add" | "remove" | "replace";

export type ScimPatchOperation = {
  op: ScimPatchOp;
  path?: string;
  value?: unknown;
};

export type ScimPatchAttribute = {
  op: ScimPatchOp;
  attribute: string;
  value?: unknown;
};

const patchRequestSchema = z.object({
  schemas: z.array(z.string()),
  Operations: z.array(
    z.object({
      op: z.string(),
      path: z.string().optional(),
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
  if (!parsed.success || !parsed.data.schemas.includes(SCIM_PATCH_SCHEMA)) {
    throw new InvalidRequestError(
      `Request body must include 'schemas' with '${SCIM_PATCH_SCHEMA}'.`,
    );
  }
  return parsed.data.Operations.map((operation) => ({
    op: scimOp(operation.op),
    path: operation.path,
    value: operation.value,
  }));
}

function attributeName(path: string) {
  const segment = path.split(":").at(-1) ?? path;
  return segment.split(/[.[]/)[0];
}

export function scimPatchAttributes(
  operation: ScimPatchOperation,
): ScimPatchAttribute[] {
  if (operation.path !== undefined) {
    return [
      {
        op: operation.op,
        attribute: attributeName(operation.path),
        value: operation.value,
      },
    ];
  }
  if (
    operation.op === "remove" ||
    operation.value === null ||
    typeof operation.value !== "object" ||
    Array.isArray(operation.value)
  ) {
    throw new InvalidRequestError(
      "A PATCH op without a path needs an object value",
    );
  }
  return Object.entries(operation.value).map(([attribute, value]) => ({
    op: operation.op,
    attribute,
    value,
  }));
}
