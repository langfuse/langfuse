import * as z from "zod";

import { LangfuseNotFoundError } from "@langfuse/shared";
import * as apiKeyRepository from "@langfuse/shared/src/server/auth/apiKeys";

import { auditLog } from "@/src/features/audit-logs/auditLog";
import { type Principal } from "@/src/features/auth/policy/types";
import { type ServerContext } from "@/src/features/context/server";
import { withTransaction } from "@/src/features/context/withTransaction";
import { assertAccess } from "@/src/features/rbac/utils/checkAccess";

/** DeleteApiKeySchema names one api key by id and the project, organization, or user it belongs to */
export const DeleteApiKeySchema = z.discriminatedUnion("scope", [
  z.object({
    scope: z.literal("PROJECT"),
    projectId: z.string(),
    id: z.string(),
  }),
  z.object({
    scope: z.literal("ORGANIZATION"),
    orgId: z.string(),
    id: z.string(),
  }),
  z.object({
    scope: z.literal("USER"),
    orgId: z.string(),
    userId: z.string(),
    id: z.string(),
  }),
]);

/** deleteApiKey deletes one api key of the project, organization, or user it claims, once the caller may, and audits it as the caller */
export async function deleteApiKey({
  ctx,
  input,
}: {
  ctx: ServerContext;
  input: DeleteApiKeyInput;
}) {
  assertCanDeleteApiKey(ctx, input);
  await withTransaction(ctx, async (txCtx, tx) => {
    const [apiKey] = await apiKeyRepository.deleteApiKeys(tx, toFilters(input));
    if (!apiKey) throw new LangfuseNotFoundError();
    await auditLog({
      ctx: txCtx,
      input: {
        resourceType: "apiKey",
        resourceId: apiKey.id,
        action: "delete",
        before: apiKey,
        orgId: apiKey.orgId ?? apiKey.project?.orgId ?? "",
        projectId: apiKey.projectId ?? undefined,
      },
    });
  });
}

/** assertCanDeleteApiKey throws a 401 or 403 unless the caller may delete keys of the claimed project, organization, or user */
function assertCanDeleteApiKey(ctx: ServerContext, input: DeleteApiKeyInput) {
  switch (input.scope) {
    case "PROJECT":
      return assertAccess({
        ctx,
        action: "apiKeys:CUD",
        projectId: input.projectId,
      });
    case "ORGANIZATION":
      return assertAccess({
        ctx,
        action: "organization:CRUD_apiKeys",
        orgId: input.orgId,
      });
    case "USER":
      if (input.userId === principalUserId(ctx.principal)) return;
      return assertAccess({
        ctx,
        action: "organization:CRUD_apiKeys",
        orgId: input.orgId,
      });
  }
}

/** principalUserId is the user a signed-in or ephemeral principal acts as */
function principalUserId(principal: Principal): string | undefined {
  if (principal.kind === "user") return principal.user.id;
  if (principal.kind === "ephemeral") return principal.userId;
  return undefined;
}

/** toFilters turns every claim the check relied on into a filter, so a false claim matches no key */
function toFilters(
  input: DeleteApiKeyInput,
): apiKeyRepository.DeleteApiKeysParams {
  const filters = { id: input.id, scope: input.scope };
  // service keys of the gateway are managed on the gateway pages; user keys are gateway keys too
  const serviceKeyFilters = { ...filters, isGatewayKey: false };
  switch (input.scope) {
    case "PROJECT":
      return {
        ...serviceKeyFilters,
        isInAppAgentKey: false,
        projectId: input.projectId,
      };
    case "ORGANIZATION":
      return {
        ...serviceKeyFilters,
        isInAppAgentKey: false,
        orgId: input.orgId,
      };
    case "USER":
      return { ...filters, orgId: input.orgId, userId: input.userId };
  }
}

/** DeleteApiKeyInput names one api key by id and the project, organization, or user it belongs to */
export type DeleteApiKeyInput = z.infer<typeof DeleteApiKeySchema>;
