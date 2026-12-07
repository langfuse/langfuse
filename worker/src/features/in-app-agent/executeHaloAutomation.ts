import { prisma } from "@langfuse/shared/src/db";
import { compactEvents } from "@ag-ui/client";
import { EventType } from "@ag-ui/core";
import { getLangfuseAIAwsProfile, logger } from "@langfuse/shared/src/server";
import { deleteApiKeys } from "@langfuse/shared/src/server/auth/apiKeys";
import { createTemporaryMcpKey } from "./createTemporaryMcpKey";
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
import {
  shouldFlushPersistedEvent,
  toPersistableAgentEvent,
} from "@langfuse/shared/in-app-agent/server/persistence";
import { compactPersistedEventDeltas } from "@langfuse/shared/in-app-agent/server/eventCompaction";
import type { AgUiEvent } from "@langfuse/shared/in-app-agent";
import { cleanupRunMcpApiKey } from "@langfuse/shared/in-app-agent/server/runLifecycle";
import { env } from "../../env";
import { resolveLangfuseMcpUrl } from "./resolveLangfuseMcpUrl";
import { executeAgentRun } from "./executeAgentRun";
import { getInAppAgentPromptAndSkills } from "./runtime/promptAndSkills";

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
    renewHaloAutomationLease(prisma, projectId, runId, deadline)
      .then(async (renewed) => {
        if (!renewed) {
          controller.abort("lease_lost");
        }
      })
      .catch(() => controller.abort("lease_lost"))
      .finally(() => {
        heartbeatPending = false;
      });
  }, 1_000);
}

function initializeRun(claimed: ClaimedRun, orgId: string) {
  const { automation, run, deadline } = claimed;
  const { projectId } = automation;
  const runId = run.id;
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM halo_automation_runs WHERE id = ${runId} FOR UPDATE`;
    await assertHaloAutomationLease(tx, projectId, runId);
    const key = await createTemporaryMcpKey(tx, {
      orgId,
      projectId,
      userId: null,
      name: `Halo automation ${automation.id}`,
      expiresAt: new Date(deadline),
    });
    const linked = await tx.inAppAgentRun.updateMany({
      where: {
        id: runId,
        projectId,
        status: "RUNNING",
        finishedAt: null,
        cancelRequestedAt: null,
        leaseExpiresAt: { gt: new Date() },
        expiresAt: { gt: new Date() },
      },
      data: { mcpApiKeyId: key.id },
    });
    if (!linked.count)
      throw new Error("Halo automation run ended before initialization.");
    return key;
  });
}

async function resolveRunConfig(projectId: string) {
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
    !isInAppAgentInstanceEnabled() ||
    !model ||
    !mcpUrl ||
    !project?.organization.aiFeaturesEnabled
  ) {
    throw new Error("Halo is unavailable for this project.");
  }
  return { model, mcpUrl, orgId: project.orgId };
}

function createEventPersister(
  projectId: string,
  runId: string,
  controller: AbortController,
) {
  let sequenceNumber = 0;
  const pendingEvents: AgUiEvent[] = [];
  async function flush() {
    if (controller.signal.aborted) return;

    const pendingCount = pendingEvents.length;
    const compactedEvents = compactEvents(
      compactPersistedEventDeltas(pendingEvents.slice(0, pendingCount)),
    ) as AgUiEvent[];
    if (compactedEvents.length === 0) {
      pendingEvents.splice(0, pendingCount);
      return;
    }

    await prisma.$transaction(async (tx) => {
      // Serialize transcript writes with cancellation and lease reconciliation.
      await tx.$queryRaw`SELECT id FROM halo_automation_runs WHERE id = ${runId} FOR UPDATE`;
      await tx.$queryRaw`SELECT id FROM in_app_agent_runs WHERE id = ${runId} AND project_id = ${projectId} FOR UPDATE`;
      try {
        await assertHaloAutomationLease(tx, projectId, runId);
      } catch (error) {
        controller.abort("lease_lost");
        throw error;
      }
      await tx.inAppAgentEvent.createMany({
        data: compactedEvents.map((pendingEvent, index) => ({
          projectId,
          conversationId: runId,
          runId,
          sequenceNumber: sequenceNumber + index + 1,
          type: pendingEvent.type,
          event: JSON.parse(JSON.stringify(pendingEvent)),
        })),
      });
    });
    sequenceNumber += compactedEvents.length;
    pendingEvents.splice(0, pendingCount);
  }

  async function persist(event: AgUiEvent) {
    if (controller.signal.aborted) return;
    pendingEvents.push(event);
    if (
      event.type === EventType.RUN_STARTED ||
      shouldFlushPersistedEvent(event)
    ) {
      await flush();
    }
  }

  return { persist, flush };
}

async function runAgent(
  claimed: ClaimedRun,
  config: Awaited<ReturnType<typeof resolveRunConfig>>,
  apiKey: Awaited<ReturnType<typeof initializeRun>>,
  controller: AbortController,
  onError: () => void,
) {
  const { run, automation, toolPolicy } = claimed;
  const runId = run.id;
  const { projectId } = automation;
  const { persist, flush } = createEventPersister(projectId, runId, controller);
  const assertActive = () =>
    assertHaloAutomationLease(prisma, projectId, runId);
  const input = {
    threadId: runId,
    runId,
    state: null,
    messages: [{ id: runId, role: "user" as const, content: run.instruction }],
    tools: [],
    context: [],
    forwardedProps: {},
  };
  await persist({ type: EventType.RUN_STARTED, threadId: runId, runId, input });
  await assertActive();
  try {
    await executeAgentRun({
      input,
      signal: controller.signal,
      options: {
        automation: { assertActive },
        model: config.model,
        awsProfile: getLangfuseAIAwsProfile() ?? undefined,
        langfuseMcp: {
          url: config.mcpUrl,
          publicKey: apiKey.publicKey,
          secretKey: apiKey.secretKey,
          toolPolicy,
        },
        ...getInAppAgentPromptAndSkills(controller.signal),
        onEvent: async (event) => {
          const persistable = toPersistableAgentEvent(event);
          if (persistable && persistable.type !== EventType.RUN_STARTED) {
            await persist(persistable);
          }
        },
        onError,
      },
    });
  } finally {
    await flush();
  }
}

async function finishRun(
  projectId: string,
  runId: string,
  failureReason: "AGENT_ERROR" | "WORKER_LOST" | null,
) {
  const finishedAt = new Date();
  await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM halo_automation_runs WHERE id = ${runId} FOR UPDATE`;
    await tx.$queryRaw`SELECT id FROM in_app_agent_runs WHERE id = ${runId} AND project_id = ${projectId} FOR UPDATE`;
    const agentRun = await tx.inAppAgentRun.findFirst({
      where: { id: runId, projectId },
      select: { cancelRequestedAt: true },
    });
    const cancelled = Boolean(agentRun?.cancelRequestedAt);
    const status = (() => {
      if (cancelled) return "CANCELED";
      if (failureReason) return "FAILED";
      return "SUCCEEDED";
    })();
    await finalizeHaloAutomationRun(tx, projectId, runId, {
      where: { status: "RUNNING" },
      agentWhere: {
        leaseExpiresAt: { gt: finishedAt },
        expiresAt: { gt: finishedAt },
      },
      data: {
        status,
        reason: cancelled ? null : failureReason,
        finishedAt,
      },
    });
  });
}

async function cleanupRunKey(
  projectId: string,
  runId: string,
  apiKeyId: string,
) {
  await cleanupRunMcpApiKey({
    prisma,
    projectId,
    runId,
    apiKeyId,
    deleteApiKey: async (id) => {
      await deleteApiKeys(prisma, { projectId, id, isInAppAgentKey: true });
    },
  });
}

export async function executeHaloAutomation(
  claimed: ClaimedRun,
  controller: AbortController,
) {
  const { run, automation, deadline } = claimed;
  const { projectId } = automation;
  const runId = run.id;
  const timeout = setTimeout(
    () => controller.abort("deadline"),
    Math.max(0, deadline - Date.now()),
  );
  const heartbeat = startRunHeartbeat(controller, projectId, runId, deadline);

  let apiKeyId: string | undefined;
  let failed = false;
  try {
    if (controller.signal.aborted) return;
    const config = await resolveRunConfig(projectId);
    if (controller.signal.aborted) return;
    const apiKey = await initializeRun(claimed, config.orgId);
    apiKeyId = apiKey.id;
    if (controller.signal.aborted) return;
    await runAgent(claimed, config, apiKey, controller, () => {
      failed = true;
    });
  } catch (error) {
    failed = true;
    logger.error("Halo automation execution failed", { runId, error });
  } finally {
    clearInterval(heartbeat);
    clearTimeout(timeout);
    try {
      const abortReason: unknown = controller.signal.reason;
      // Reconciliation finalizes expired runs without a live lease.
      if (abortReason !== "deadline") {
        let failureReason: "AGENT_ERROR" | "WORKER_LOST" | null = null;
        if (abortReason === "worker_shutdown" || abortReason === "lease_lost") {
          failureReason = "WORKER_LOST";
        } else if (failed || controller.signal.aborted) {
          failureReason = "AGENT_ERROR";
        }
        await finishRun(projectId, runId, failureReason);
      }
    } finally {
      if (apiKeyId) await cleanupRunKey(projectId, runId, apiKeyId);
    }
  }
}
