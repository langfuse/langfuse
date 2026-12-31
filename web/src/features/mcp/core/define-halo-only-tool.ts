import { ForbiddenError } from "@langfuse/shared";
import {
  OrganizationId,
  ProjectId,
  type ProjectAction,
} from "@langfuse/shared/rbac";
import { prisma } from "@langfuse/shared/src/db";
import { getPoliciesForUser } from "@/src/features/auth/policy/contextResolver";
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

/** Throws unless the user may take every action in the context's project now. */
export async function requireUserProjectAccess(
  context: AuthorizedServerContext,
  userId: string,
  actions: readonly ProjectAction[],
) {
  const policies = [await getPoliciesForUser(prisma, userId)];
  for (const action of actions) {
    const decision = authorize(
      { policies },
      OrganizationId(context.orgId),
      action,
      ProjectId(context.projectId),
    );
    if (!decision.success) throw decision.error;
  }
}

/** Interactive Halo keys must not grant more than their creator can do now. */
export async function requireHaloUser(
  context: AuthorizedServerContext,
  actions: readonly ProjectAction[],
) {
  const userId = haloUser(context);
  if (!userId) throw new ForbiddenError();
  await requireUserProjectAccess(context, userId, actions);
  return userId;
}

export function defineHaloOnlyTool<Input, const Name extends string>(
  options: Omit<DefineToolOptions<Input, Name>, "handler"> & {
    handler: (
      input: Input,
      context: AuthorizedServerContext & { userId: string },
      request: Parameters<ToolHandler<Input>>[2],
    ) => Promise<unknown>;
    action: ProjectAction;
  },
): [ToolDefinition<Name>, ToolHandler<Input>] {
  const [definition, handler] = defineTool<Input, Name>({
    ...options,
    handler: async (input, context, request) => {
      const userId = await requireHaloUser(context, [
        options.action,
        ...(options.additionalActions ?? []),
      ]);
      return options.handler(input, { ...context, userId }, request);
    },
  });
  return [
    { ...definition, isAvailable: (context) => Boolean(haloUser(context)) },
    handler,
  ];
}
