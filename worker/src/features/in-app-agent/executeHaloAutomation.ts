import { prisma } from "@langfuse/shared/src/db";
import { EventType } from "@ag-ui/core";
import {
  getLangfuseAIAwsProfile,
  logger,
  redis,
} from "@langfuse/shared/src/server";
import {
  createApiKey,
  deleteInAppAgentMcpApiKeyFromDb,
} from "@langfuse/shared/src/server/auth/apiKeys";
import {
  OrganizationId,
  ProjectId,
  SystemRoleId,
  UserId,
} from "@langfuse/shared/rbac";
import { InAppAgentRunStatus } from "@langfuse/shared/in-app-agent";
import {
  assertHaloAutomationLease,
  type claimHaloAutomationRun,
  finalizeHaloAutomationRun,
  renewHaloAutomationLease,
} from "@langfuse/shared/in-app-agent/server/automationExecution";
import {
  getInAppAgentModelConfig,
  isInAppAgentInstanceEnabled,
} from "@langfuse/shared/in-app-agent/server/modelProvider";
import { toPersistableAgentEvent } from "@langfuse/shared/in-app-agent/server/persistence";
import { env as sharedEnv } from "@langfuse/shared/src/env";
import { env } from "../../env";
import { resolveLangfuseMcpUrl } from "./resolveLangfuseMcpUrl";
import { createAgUiStream } from "./runtime/agent";
import { getInAppAgentPromptClient } from "./runtime/promptClient";
import { InAppAgentSkillSource } from "./runtime/skill-source";

type ClaimedRun = NonNullable<
  Awaited<ReturnType<typeof claimHaloAutomationRun>>
>;

function startRunHeartbeat(
  controller: AbortController,
  projectId: string,
  runId: string,
  deadline: number,
) {
  let heartbeatPending = false;
  return setInterval(() => {
    if (heartbeatPending || controller.signal.aborted) return;
    heartbeatPending = true;
    void renewHaloAutomationLease(prisma, runId, deadline)
      .then(async (renewed) => {
        if (!renewed) {
          controller.abort();
          return;
        }
        await prisma.inAppAgentRun.updateMany({
          where: { id: runId, projectId, finishedAt: null },
          data: { heartbeatAt: new Date() },
        });
      })
      .catch(() => controller.abort())
      .finally(() => {
        heartbeatPending = false;
      });
  }, 1_000);
}

function initializeRun(claimed: ClaimedRun, creatorId: string, orgId: string) {
  const { automation, run, deadline } = claimed;
  const { projectId } = automation;
  const runId = run.id;
  return prisma.$transaction(async (tx) => {
    const key = await createApiKey(tx, {
      tenant: OrganizationId(orgId),
      scope: ProjectId(projectId),
      role: SystemRoleId("LEGACY_PROJECT_API_KEY"),
      createdBy: UserId(creatorId),
      name: `Halo automation ${automation.id}`,
      expiresAt: new Date(deadline),
      isInAppAgentKey: true,
    });
    const linked = await tx.haloAutomationRun.updateMany({
      where: {
        id: runId,
        status: "RUNNING",
        leaseExpiresAt: { gt: new Date() },
      },
      data: { mcpApiKeyId: key.id, conversationId: runId },
    });
    if (!linked.count)
      throw new Error("Halo automation run ended before initialization.");
    await tx.inAppAgentConversation.create({
      data: {
        id: runId,
        projectId,
        createdByUserId: creatorId,
        title: "Halo automation",
      },
    });
    await tx.inAppAgentRun.create({
      data: {
        id: runId,
        projectId,
        conversationId: runId,
        triggeredByUserId: run.triggeredByUserId,
        status: InAppAgentRunStatus.RUNNING,
        claimedAt: run.startedAt,
        heartbeatAt: run.startedAt,
        mcpApiKeyId: key.id,
      },
    });
    return key;
  });
}

export async function executeHaloAutomation(claimed: ClaimedRun) {
  const { run, automation, deadline, toolPolicy } = claimed;
  const { projectId } = automation;
  const runId = run.id;
  const controller = new AbortController();
  const timeout = setTimeout(
    () => controller.abort(),
    Math.max(0, deadline - Date.now()),
  );
  const assertActive = () =>
    assertHaloAutomationLease(prisma, projectId, runId);
  const heartbeat = startRunHeartbeat(controller, projectId, runId, deadline);

  let apiKeyId: string | undefined;
  let failed = false;
  try {
    const model = getInAppAgentModelConfig({});
    const mcpUrl = resolveLangfuseMcpUrl({
      mcpBaseUrl: env.LANGFUSE_MCP_BASE_URL,
      nextAuthUrl: env.NEXTAUTH_URL,
    });
    const project = await prisma.project.findFirst({
      where: { id: projectId, deletedAt: null },
      include: { organization: true },
    });
    if (
      !automation.creatorId ||
      !isInAppAgentInstanceEnabled() ||
      !model ||
      !mcpUrl ||
      !project?.organization.aiFeaturesEnabled
    ) {
      throw new Error("Halo is unavailable for this project.");
    }
    const apiKey = await initializeRun(
      claimed,
      automation.creatorId,
      project.orgId,
    );
    apiKeyId = apiKey.id;

    let sequenceNumber = 0;
    const persist = async (
      event: Parameters<typeof toPersistableAgentEvent>[0],
    ) => {
      if (controller.signal.aborted) return;
      await prisma.$transaction(async (tx) => {
        // Serialize transcript writes with cancellation and lease reconciliation.
        await tx.$queryRaw`SELECT id FROM halo_automation_runs WHERE id = ${runId} FOR UPDATE`;
        try {
          await assertHaloAutomationLease(tx, projectId, runId);
        } catch (error) {
          controller.abort();
          throw error;
        }
        await tx.inAppAgentEvent.create({
          data: {
            projectId,
            conversationId: runId,
            runId,
            sequenceNumber: ++sequenceNumber,
            type: event.type,
            event: JSON.parse(JSON.stringify(event)),
          },
        });
      });
    };
    const messages = [
      { id: runId, role: "user" as const, content: run.instruction },
    ];
    const input = {
      threadId: runId,
      runId,
      state: null,
      messages,
      tools: [],
      context: [],
      forwardedProps: {},
    };
    await persist({
      type: EventType.RUN_STARTED,
      threadId: runId,
      runId,
      input,
    });
    const useLocalPrompt =
      env.NODE_ENV === "development" || !env.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION;
    await assertActive();
    const stream = await createAgUiStream({
      input,
      signal: controller.signal,
      options: {
        automation: { assertActive },
        model,
        awsProfile: getLangfuseAIAwsProfile() ?? undefined,
        langfuseMcp: {
          url: mcpUrl,
          publicKey: apiKey.publicKey,
          secretKey: apiKey.secretKey,
          toolPolicy,
        },
        redirectAction: { projectId, isV4Enabled: false },
        useLocalPrompt,
        ...(useLocalPrompt
          ? {}
          : { langfuseClient: getInAppAgentPromptClient() }),
        skillSource: new InAppAgentSkillSource({
          tag: env.LANGFUSE_IN_APP_AGENT_SKILLS_TAG,
          baseUrl: sharedEnv.LANGFUSE_AI_FEATURES_HOST,
          publicKey: sharedEnv.LANGFUSE_AI_FEATURES_PUBLIC_KEY,
          secretKey: sharedEnv.LANGFUSE_AI_FEATURES_SECRET_KEY,
          signal: controller.signal,
        }),
        onEvent: async (event) => {
          const persistable = toPersistableAgentEvent(event);
          if (persistable && persistable.type !== "RUN_STARTED")
            await persist(persistable);
        },
        onError: () => {
          failed = true;
        },
      },
    });
    const reader = stream.getReader();
    try {
      while (!(await reader.read()).done) {
        // Events are persisted independently of the transport.
      }
    } finally {
      reader.releaseLock();
    }
  } catch (error) {
    failed = true;
    logger.error("Halo automation execution failed", { runId, error });
  } finally {
    clearInterval(heartbeat);
    clearTimeout(timeout);
    const finishedAt = new Date();
    const failedBeforeLeaseExpired = failed || controller.signal.aborted;
    try {
      await prisma.$transaction((tx) =>
        finalizeHaloAutomationRun(tx, projectId, runId, {
          where: {
            status: "RUNNING",
            leaseExpiresAt: { gt: finishedAt },
          },
          data: {
            status: failedBeforeLeaseExpired ? "FAILED" : "SUCCEEDED",
            reason: failedBeforeLeaseExpired ? "AGENT_ERROR" : null,
            finishedAt,
          },
        }),
      );
    } finally {
      if (apiKeyId) {
        await deleteInAppAgentMcpApiKeyFromDb({
          prisma,
          projectId,
          id: apiKeyId,
          redis,
        });
      }
    }
  }
}
