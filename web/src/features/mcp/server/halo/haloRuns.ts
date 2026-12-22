/**
 * Halo over MCP: the service behind askHalo and the Halo task kind.
 *
 * An external MCP client hands Halo a prompt; Halo runs it as a durable
 * background run, the same run the Langfuse UI starts, in a conversation owned
 * by the API key's user. The conversation shows up in that user's Halo chats,
 * where tool approvals are decided: MCP clients read and cancel a turn as a
 * task but never approve one of Halo's writes. What Halo does without asking
 * stays within what both the user and the calling key may do.
 */

import {
  ForbiddenError,
  hasEntitlementBasedOnPlan,
  LangfuseNotFoundError,
} from "@langfuse/shared";
import { prisma } from "@langfuse/shared/src/db";
import {
  IN_APP_AGENT_LANGFUSE_MCP_TOOL_POLICIES,
  InAppAgentRunStatus,
  InAppAgentRunStatusSchema,
  type AgUiMessage,
  type InAppAgentMcpToolPolicy,
} from "@langfuse/shared/in-app-agent";
import { isInAppAgentInstanceEnabled } from "@langfuse/shared/in-app-agent/server/modelProvider";
import { getPoliciesForUser } from "@/src/features/auth/policy/contextResolver";
import { createInAppAgentConversationId } from "@/src/features/in-app-agent/ids";
import { assertInAppAgentModelConfigured } from "@/src/features/in-app-agent/server/availability";
import {
  cancelBackgroundRun,
  getBackgroundConversationSnapshot,
  startBackgroundRun,
} from "@/src/features/in-app-agent/server/backgroundRunService";
import { assertInAppAgentRateLimit } from "@/src/features/in-app-agent/server/rateLimit";
import { authorize, authorizeProject } from "@/src/features/rbac/authorize";
import {
  OrganizationId,
  ProjectId,
  type ProjectAction,
} from "@langfuse/shared/rbac";
import { getProductBaseUrl } from "@/src/utils/base-url";
import type { AuthorizedServerContext, ServerContext } from "../../types";

/** Whether this deployment and the key's plan offer Halo over MCP. */
export function isHaloOverMcpEnabled(context: ServerContext): boolean {
  return (
    // Halo's own keys must never be able to start Halo.
    !context.inAppAgent &&
    context.auth.principal.kind === "apiKey" &&
    !context.auth.principal.isInAppAgentKey &&
    isInAppAgentInstanceEnabled() &&
    hasEntitlementBasedOnPlan({
      plan: context.plan,
      entitlement: "in-app-agent",
    })
  );
}

/** What Halo's tools that never ask for approval require. */
const HALO_UNATTENDED_ACTIONS: readonly ProjectAction[] = [
  ...new Set(
    Object.values<InAppAgentMcpToolPolicy>(
      IN_APP_AGENT_LANGFUSE_MCP_TOOL_POLICIES,
    ).flatMap((policy) =>
      policy.approval === "none"
        ? [policy.scope, ...(policy.additionalScopes ?? [])]
        : [],
    ),
  ),
];

/**
 * The user Halo runs as: the user a user-scoped key is bound to, else the
 * key's creator. They must still be able to read the project, the key must
 * hold every action Halo could take as them without asking, and the
 * organization must have AI features on.
 */
async function resolveHaloUser(context: AuthorizedServerContext) {
  const apiKey = await prisma.apiKey.findUnique({
    where: { id: context.apiKeyId },
    select: { userId: true, createdByUserId: true },
  });
  const userId = apiKey?.userId ?? apiKey?.createdByUserId;
  if (!userId) {
    throw new ForbiddenError(
      "Halo runs as a Langfuse user. Use an API key that a user created.",
    );
  }

  const userPolicies = { policies: [await getPoliciesForUser(prisma, userId)] };
  const userCan = (action: ProjectAction) =>
    authorize(
      userPolicies,
      OrganizationId(context.orgId),
      action,
      ProjectId(context.projectId),
    );
  const decision = userCan("project:read");
  if (!decision.success) throw decision.error;
  const beyondKey = HALO_UNATTENDED_ACTIONS.filter(
    (action) =>
      userCan(action).success &&
      !authorizeProject(context.auth, action, context.projectId).success,
  );
  if (beyondKey.length > 0) {
    throw new ForbiddenError(
      `Halo would read with permissions this API key lacks: ${beyondKey.join(", ")}. Use a key with full project access.`,
    );
  }

  const [user, project] = await Promise.all([
    prisma.user.findUnique({
      where: { id: userId },
      select: { v4BetaEnabled: true },
    }),
    prisma.project.findUnique({
      where: { id: context.projectId },
      select: {
        organization: {
          select: { aiFeaturesEnabled: true, aiTelemetryEnabled: true },
        },
      },
    }),
  ]);
  if (!user) throw new ForbiddenError();
  if (!project?.organization.aiFeaturesEnabled) {
    throw new ForbiddenError(
      "AI features are turned off for this organization.",
    );
  }

  return {
    userId,
    isV4Enabled: user.v4BetaEnabled,
    aiTelemetryEnabled: project.organization.aiTelemetryEnabled,
  };
}

/**
 * Starts a turn. `startBackgroundRun` refuses a conversation Halo is still
 * responding in and enforces the active-run ceilings; the daily run budget is
 * checked here, as the Langfuse UI's router does.
 */
export async function startHaloTurn(params: {
  context: AuthorizedServerContext;
  prompt: string;
  conversationId?: string;
}) {
  const { context } = params;
  const user = await resolveHaloUser(context);
  if (params.conversationId) {
    // Grants let Halo write without asking; over MCP every write asks.
    const conversation = await prisma.inAppAgentConversation.findFirst({
      where: {
        id: params.conversationId,
        projectId: context.projectId,
        createdByUserId: user.userId,
        deletedAt: null,
      },
      select: { alwaysAllowedTools: true },
    });
    if (conversation && conversation.alwaysAllowedTools.length > 0) {
      throw new ForbiddenError(
        "This conversation lets Halo make changes without asking, so it can only be continued in Langfuse.",
      );
    }
  }
  const modelConfig = assertInAppAgentModelConfigured();
  await assertInAppAgentRateLimit(
    {
      orgId: context.orgId,
      plan: context.plan,
      projectId: context.projectId,
      rateLimitOverrides: context.rateLimitOverrides,
      apiKeyId: context.apiKeyId,
      publicKey: context.publicKey,
      isIngestionSuspended: false,
      accessAuditLogEnabled: null,
    },
    "in-app-agent-run",
  );

  return startBackgroundRun({
    prisma,
    projectId: context.projectId,
    orgId: context.orgId,
    plan: context.plan,
    conversationId: params.conversationId ?? createInAppAgentConversationId(),
    userId: user.userId,
    message: params.prompt,
    context: [],
    isV4Enabled: user.isV4Enabled,
    model: modelConfig.modelId,
    aiTelemetryEnabled: user.aiTelemetryEnabled,
    // Writes wait for the user's approval in the Langfuse UI.
    approvalMode: "ask",
    source: "mcp",
  });
}

/** The state of one turn: the run a prompt started and its continuations. */
export type HaloTurn = {
  conversationId: string;
  status:
    | "working"
    | "awaiting_approval"
    | "completed"
    | "failed"
    | "cancelled";
  createdAt: Date;
  updatedAt: Date;
  url: string;
  reply: string;
  toolCalls: string[];
  /** Tools waiting for the user's approval in Langfuse. */
  pendingApprovals: string[];
  error?: string;
};

/** The turn the run `runId` started. */
export async function getHaloTurn(
  context: AuthorizedServerContext,
  runId: string,
): Promise<HaloTurn> {
  return (await loadHaloTurn(context, runId)).turn;
}

/** Stops the turn's current run; a finished turn is left as it is. */
export async function cancelHaloTurn(
  context: AuthorizedServerContext,
  runId: string,
): Promise<void> {
  const { turn, lastRunId, userId } = await loadHaloTurn(context, runId);
  if (turn.status !== "working" && turn.status !== "awaiting_approval") return;
  await cancelBackgroundRun({
    prisma,
    projectId: context.projectId,
    conversationId: turn.conversationId,
    runId: lastRunId,
    userId,
  });
}

/**
 * Reads a turn of a conversation the key's user owns. Approving a tool
 * continues a turn in a new run, so a turn spans the runs from the one a user
 * message started up to the next such run, and its status is its newest run's.
 */
async function loadHaloTurn(context: AuthorizedServerContext, runId: string) {
  const { userId } = await resolveHaloUser(context);
  const conversationId = (
    await prisma.inAppAgentRun.findUnique({
      where: { id_projectId: { id: runId, projectId: context.projectId } },
      select: { conversationId: true },
    })
  )?.conversationId;
  if (!conversationId) throw new LangfuseNotFoundError("Halo run not found");

  // Checks ownership and reconciles runs that lost their worker.
  const snapshot = await getBackgroundConversationSnapshot({
    prisma,
    projectId: context.projectId,
    conversationId,
    userId,
  });
  const runs = await prisma.inAppAgentRun.findMany({
    where: { projectId: context.projectId, conversationId },
    orderBy: { createdAt: "asc" },
    select: {
      id: true,
      status: true,
      createdAt: true,
      updatedAt: true,
      errorMessage: true,
      request: true,
    },
  });

  const start = runs.findIndex((run) => run.id === runId);
  if (start === -1) throw new LangfuseNotFoundError("Halo run not found");
  const next = runs.findIndex(
    (run, index) => index > start && startsTurn(run.request),
  );
  const turnRuns = runs.slice(start, next === -1 ? undefined : next);
  const first = turnRuns[0]!;
  const last = turnRuns.at(-1)!;

  const runIds = new Set(turnRuns.map((run) => run.id));
  const assistantMessages = snapshot.messages.filter(
    (message): message is Extract<AgUiMessage, { role: "assistant" }> =>
      message.role === "assistant" &&
      message.runId !== undefined &&
      runIds.has(message.runId),
  );
  const status = toTurnStatus(last.status);
  const turn: HaloTurn = {
    conversationId,
    status,
    createdAt: first.createdAt,
    updatedAt: last.updatedAt,
    url: new URL(
      `project/${encodeURIComponent(context.projectId)}/halo/chats/${encodeURIComponent(conversationId)}`,
      getProductBaseUrl(),
    ).toString(),
    reply: assistantMessages
      .map((message) => message.content?.trim())
      .filter(Boolean)
      .join("\n\n"),
    toolCalls: assistantMessages.flatMap(
      (message) => message.toolCalls?.map((call) => call.function.name) ?? [],
    ),
    pendingApprovals: snapshot.pendingToolApprovals
      .filter((approval) => runIds.has(approval.runId))
      .map((approval) => approval.approvalRequest.toolName),
    ...(status === "failed"
      ? { error: last.errorMessage ?? "Halo couldn't finish this turn." }
      : {}),
  };
  return { turn, lastRunId: last.id, userId };
}

function toTurnStatus(status: string | null): HaloTurn["status"] {
  const parsed = InAppAgentRunStatusSchema.safeParse(status);
  switch (parsed.success ? parsed.data : InAppAgentRunStatus.QUEUED) {
    case InAppAgentRunStatus.AWAITING_APPROVAL:
      return "awaiting_approval";
    case InAppAgentRunStatus.SUCCEEDED:
      return "completed";
    case InAppAgentRunStatus.FAILED:
      return "failed";
    case InAppAgentRunStatus.CANCELLED:
      return "cancelled";
    default:
      return "working";
  }
}

/** A run that a user message started, not an approval's continuation. */
function startsTurn(request: unknown) {
  return (
    typeof request === "object" &&
    request !== null &&
    (request as { kind?: unknown }).kind === "userMessage"
  );
}
