import { ForbiddenError } from "@langfuse/shared";
import { OrganizationId, ProjectId } from "@langfuse/shared/rbac";
import { prisma } from "@langfuse/shared/src/db";
import { getPoliciesForUser } from "@/src/features/auth/policy/contextResolver";
import type { __dangerouslySkipAuthz } from "@/src/features/public-api/server/enforceAuth";
import { authorize } from "@/src/features/rbac/authorize";
import type { AuthorizedServerContext, ServerContext } from "../types";
import {
  defineTool,
  type DefineToolOptions,
  type ToolDefinition,
  type ToolHandler,
} from "./define-tool";

function haloUser(context: ServerContext) {
  const principal = context.auth?.principal;
  if (
    principal?.kind === "apiKey" &&
    principal.scope === "PROJECT" &&
    principal.presentation === "privateKey" &&
    principal.apiKeyId === context.apiKeyId &&
    principal.boundResource.orgId === context.orgId &&
    principal.boundResource.projectId === context.projectId &&
    principal.isInAppAgentKey &&
    context.inAppAgent
  )
    return principal.userId;
}

export function defineHaloOnlyTool<Input, const Name extends string>(
  options: Omit<DefineToolOptions<Input, Name>, "handler"> & {
    handler: (
      input: Input,
      context: AuthorizedServerContext & { userId: string },
      request: Parameters<ToolHandler<Input>>[2],
    ) => Promise<unknown>;
    action: Exclude<
      DefineToolOptions<Input, Name>["action"],
      typeof __dangerouslySkipAuthz
    >;
  },
): [ToolDefinition<Name>, ToolHandler<Input>] {
  const [definition, handler] = defineTool<Input, Name>({
    ...options,
    handler: async (input, context, request) => {
      const userId = haloUser(context);
      if (!userId) throw new ForbiddenError();
      const decision = authorize(
        { policies: [await getPoliciesForUser(prisma, userId)] },
        OrganizationId(context.orgId),
        options.action,
        ProjectId(context.projectId),
      );
      if (!decision.success) throw decision.error;
      return options.handler(input, { ...context, userId }, request);
    },
  });
  return [
    { ...definition, isAvailable: (context) => Boolean(haloUser(context)) },
    handler,
  ];
}
