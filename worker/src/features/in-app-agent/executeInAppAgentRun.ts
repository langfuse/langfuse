import { hasProjectAccessByRole, type Role } from "@langfuse/shared";
import { EventType } from "@ag-ui/core";
import { prisma } from "@langfuse/shared/src/db";
import {
  getLangfuseAIAwsProfile,
  getLangfuseAITraceSinkParams,
  HaloAutomationNotificationQueue,
  logger,
  QueueJobs,
  recordIncrement,
  traceException,
  type InAppAgentRunQueueEventType,
} from "@langfuse/shared/src/server";
import { deleteApiKeys } from "@langfuse/shared/src/server/auth/apiKeys";
import { createTemporaryMcpKey } from "./createTemporaryMcpKey";
import {
  HaloAutomationSlackDestinationConfigSchema,
  InAppAgentRunErrorCode,
  InAppAgentRunRequestSchema,
  InAppAgentRunStatus,
  getInAppAgentInstrumentationTraceId,
  parseInAppAgentInterruptEvent,
  type AgUiEvent,
  type InAppAgentRunRequest,
  type InAppAgentToolApprovalRequest,
} from "@langfuse/shared/in-app-agent";
import {
  appendRunEvents,
  createSandboxToolCallFileAccumulator,
  flushPendingRunEvents,
  getConversationEvents,
  getConversationMessagesForReplay,
  shouldFlushPersistedEvent,
  toPersistableAgentEvent,
  type PersistedConversationEvent,
} from "@langfuse/shared/in-app-agent/server/persistence";
import {
  getInAppAgentModelConfig,
  isInAppAgentInstanceEnabled,
  LANGFUSE_AI_MODEL_UNCONFIGURED_MESSAGE,
} from "@langfuse/shared/in-app-agent/server/modelProvider";
import {
  claimQueuedRun,
  cleanupTerminalRunMcpApiKeys,
  clearRunMcpApiKeyPointer,
  finishClaimedRun,
  heartbeatClaimedRun,
  reconcileConversationRuns,
} from "@langfuse/shared/in-app-agent/server/runLifecycle";
import {
  assertHaloAutomationLease,
  authorizeHaloAutomationTools,
  claimHaloAutomationRun,
  renewHaloAutomationLease,
} from "@langfuse/shared/in-app-agent/server/automationExecution";
import {
  buildInAppAgentToolApprovalSidecar,
  createInAppAgentMcpRunOverride,
  createInAppAgentToolPolicy,
  getInAppAgentApprovedMcpToolNames,
  getInAppAgentMcpAllowedToolNames,
} from "@langfuse/shared/in-app-agent/server/mcpPolicy";
import {
  IN_APP_AGENT_HEARTBEAT_INTERVAL_MS,
  IN_APP_AGENT_HEARTBEAT_STALE_MS,
  IN_APP_AGENT_RUN_MAX_DURATION_MS,
} from "@langfuse/shared/in-app-agent/server/tunables";
import {
  createInAppAgentSandboxProvider,
  getDefaultInAppAgentSandboxProviderType,
} from "./runtime/sandbox/config";
import { createInAppAgentSandbox } from "./runtime/sandbox/service";
import { executeAgentRun } from "./executeAgentRun";
import {
  createAutomationNotificationTool,
  formatAutomationNotificationInstruction,
  type EnabledAutomationNotificationDestination,
} from "./automationNotificationTool";
import { getInAppAgentPromptAndSkills } from "./runtime/promptAndSkills";
import { resolveLangfuseMcpUrl } from "./resolveLangfuseMcpUrl";
import type { AgUiRunAgentInput } from "./runtime/types";

import { env } from "../../env";

const inAppAgentApiKeyName = "In-app agent MCP session";

type AbortReason = "cancelled" | "fenced" | "worker_shutdown";

// Active runs register their AbortController so SIGTERM can abort every loop
// at its next step boundary before WorkerManager waits for jobs to drain.
const activeRunAborts = new Set<AbortController>();

export function abortActiveInAppAgentRuns(): void {
  for (const controller of activeRunAborts) {
    controller.abort("worker_shutdown" satisfies AbortReason);
  }
}

/** Thrown for claim-time revalidation failures; maps to FAILED (init_failed). */
class InAppAgentRunInitError extends Error {}

/** deleteInAppAgentMcpApiKey deletes a run's in-app agent key and invalidates its cache entries */
async function deleteInAppAgentMcpApiKey(params: {
  projectId: string;
  apiKeyId: string;
}): Promise<void> {
  await deleteApiKeys(prisma, {
    id: params.apiKeyId,
    projectId: params.projectId,
    isInAppAgentKey: true,
  });
}

export async function executeInAppAgentRun(
  params: InAppAgentRunQueueEventType,
): Promise<void> {
  const { projectId, runId, automationRunId } = params;
  const awsProfile = getLangfuseAIAwsProfile();

  // Claim CAS: zero rows means duplicate delivery or a run reconciled away
  // while queued. Reconcile then ack — Postgres owns correctness.
  const automation = automationRunId
    ? await prisma.$transaction((tx) =>
        claimHaloAutomationRun(tx, projectId, automationRunId, runId),
      )
    : null;
  if (automationRunId && !automation) {
    logger.info("Halo automation run not claimable, acknowledging delivery", {
      projectId,
      runId,
      automationRunId,
    });
    return;
  }
  const run = automation
    ? await prisma.inAppAgentRun.findUnique({
        where: { id_projectId: { id: runId, projectId } },
      })
    : await claimQueuedRun({ prisma, projectId, runId });

  if (!run) {
    logger.info("In-app agent run not claimable, acknowledging delivery", {
      projectId,
      runId,
    });

    const existing = await prisma.inAppAgentRun.findUnique({
      where: { id_projectId: { id: runId, projectId } },
      select: { conversationId: true },
    });

    if (existing) {
      await reconcileConversationRuns({
        prisma,
        projectId,
        conversationId: existing.conversationId,
      });
      await cleanupTerminalRunMcpApiKeys({
        prisma,
        projectId,
        conversationId: existing.conversationId,
        deleteApiKey: (apiKeyId) =>
          deleteInAppAgentMcpApiKey({ projectId, apiKeyId }),
      });
    }

    return;
  }

  const abortController = new AbortController();
  activeRunAborts.add(abortController);

  let deadlineTimer: NodeJS.Timeout | undefined;
  if (automation) {
    deadlineTimer = setTimeout(
      () => abortController.abort("fenced" satisfies AbortReason),
      Math.max(0, automation.deadline - Date.now()),
    );
  }
  let mcpApiKey: { id: string; publicKey: string; secretKey: string } | null =
    null;
  let mcpApiKeyCleanup: Promise<void> | undefined;
  let isApprovedContinuation = false;
  let approvedToolResultPersisted = false;
  // True once the agent stream starts: from here on, errors reaching the
  // outer catch are loop failures surfaced through the errored stream, not
  // initialization failures.
  let agentLoopStarted = false;

  // The uncovered durability window: an approved mutation may have started
  // but its result never persisted. Never generically retried. Hoisted to
  // function scope because both the loop callbacks and the outer catch can
  // record the terminal state.
  const failureCode = () =>
    isApprovedContinuation && !approvedToolResultPersisted
      ? {
          errorCode: InAppAgentRunErrorCode.OUTCOME_UNKNOWN,
          errorMessage:
            "The approved action may have completed. Verify before retrying.",
        }
      : undefined;

  // Single-flight (same shape as web's withInAppAgentMcpApiKeyCleanup):
  // onFinish cleans up before the stream errors, then the outer catch
  // runs after executeAgentRun rejects and may call this again.
  const cleanupMcpApiKey = (): Promise<void> => {
    if (!mcpApiKey) return Promise.resolve();
    const keyId = mcpApiKey.id;
    if (mcpApiKeyCleanup === undefined) {
      mcpApiKeyCleanup = (async () => {
        await deleteInAppAgentMcpApiKey({ projectId, apiKeyId: keyId });
        // Pointer is nulled after delete succeeds or the key is already gone.
        await clearRunMcpApiKeyPointer({ prisma, projectId, runId });
      })().catch((error: unknown) => {
        mcpApiKeyCleanup = undefined;
        throw error;
      });
    }
    return mcpApiKeyCleanup;
  };

  const cleanupMcpApiKeyLogged = () =>
    cleanupMcpApiKey().catch((error) =>
      logger.error("Failed to clean up in-app agent MCP API key", {
        error,
        projectId,
        runId,
      }),
    );

  let heartbeatInFlight = false;
  let lastAutomationHeartbeatAt = run.heartbeatAt?.getTime() ?? 0;
  const heartbeatTimer = setInterval(
    () => {
      if (abortController.signal.aborted) return;
      const heartbeatStartedAt = Date.now();
      if (
        automation &&
        heartbeatStartedAt - lastAutomationHeartbeatAt >=
          IN_APP_AGENT_HEARTBEAT_STALE_MS
      ) {
        abortController.abort("fenced" satisfies AbortReason);
        return;
      }
      if (heartbeatInFlight) return;
      heartbeatInFlight = true;
      (automation
        ? renewHaloAutomationLease(
            prisma,
            projectId,
            automation.run.id,
            automation.deadline,
          ).then((renewed) =>
            renewed
              ? ({ fenced: false, cancelRequestedAt: null } as const)
              : ({ fenced: true } as const),
          )
        : heartbeatClaimedRun({ prisma, projectId, runId })
      )
        .then((result) => {
          if (result.fenced) {
            abortController.abort("fenced" satisfies AbortReason);
          } else if (result.cancelRequestedAt) {
            abortController.abort("cancelled" satisfies AbortReason);
          } else if (automation) {
            lastAutomationHeartbeatAt = heartbeatStartedAt;
          }
        })
        .catch((error) => {
          logger.error("In-app agent heartbeat failed", {
            error,
            projectId,
            runId,
          });
        })
        .finally(() => {
          heartbeatInFlight = false;
        });
    },
    automation ? 1_000 : IN_APP_AGENT_HEARTBEAT_INTERVAL_MS,
  );

  try {
    // ---- Revalidate at claim; nothing from enqueue time is trusted. ----
    if (!isInAppAgentInstanceEnabled()) {
      throw new InAppAgentRunInitError(
        "In-app agent is not enabled on this instance",
      );
    }

    const modelConfig = getInAppAgentModelConfig({ modelId: run.model });

    if (!modelConfig) {
      throw new InAppAgentRunInitError(LANGFUSE_AI_MODEL_UNCONFIGURED_MESSAGE);
    }

    const conversation = await prisma.inAppAgentConversation.findFirst({
      where: { id: run.conversationId, projectId, deletedAt: null },
    });

    if (
      !conversation ||
      (automation
        ? conversation.createdByUserId !== null &&
          conversation.createdByUserId !== automation.ownerUserId
        : conversation.createdByUserId !== run.triggeredByUserId)
    ) {
      throw new InAppAgentRunInitError("Agent conversation not found");
    }

    const project = await prisma.project.findFirst({
      where: { id: projectId, deletedAt: null },
      include: { organization: true },
    });

    if (!project) {
      throw new InAppAgentRunInitError("Project not found");
    }

    if (!project.organization.aiFeaturesEnabled) {
      throw new InAppAgentRunInitError(
        "AI features are disabled for this organization",
      );
    }

    const triggeredByUserId = automation?.ownerUserId ?? run.triggeredByUserId;
    if (!triggeredByUserId) {
      // Pre-committed platform guardrail: a missing user must never
      // implicitly mean "trusted system".
      throw new InAppAgentRunInitError("Run has no triggering user");
    }
    const access = await resolveUserProjectAccess({
      userId: triggeredByUserId,
      projectId,
      orgId: project.orgId,
      authorizedByAutomation: Boolean(automation),
    });

    if (!access) {
      throw new InAppAgentRunInitError(
        "User is no longer a member of this project",
      );
    }

    if (automation) {
      const input: AgUiRunAgentInput = {
        threadId: conversation.id,
        runId,
        state: null,
        messages: [
          { id: runId, role: "user", content: automation.run.instruction },
        ],
        tools: [],
        context: [],
        forwardedProps: {},
      };
      const appended = await appendRunEvents({
        prisma,
        projectId,
        conversationId: conversation.id,
        runId,
        automationRunId,
        events: [
          {
            type: EventType.RUN_STARTED,
            threadId: conversation.id,
            runId,
            input,
          },
        ],
      });
      if (!appended) {
        throw new InAppAgentRunInitError("Halo automation lease was lost");
      }
    }

    const conversationEvents = await getConversationEvents({
      prisma,
      projectId,
      conversationId: conversation.id,
    });

    // ---- Build the agent input from the run request + persisted history. ----
    const parsedRequest = InAppAgentRunRequestSchema.safeParse(
      automation ? { kind: "userMessage", context: [] } : run.request,
    );

    if (!parsedRequest.success) {
      throw new InAppAgentRunInitError("Run request payload is invalid");
    }

    const request = parsedRequest.data;
    const replayMessages = await getConversationMessagesForReplay({
      prisma,
      projectId,
      conversationId: conversation.id,
    });
    const approvalRequest =
      request.kind === "approvalDecision"
        ? findPersistedApprovalRequest(conversationEvents, request)
        : undefined;

    if (request.kind === "approvalDecision" && !approvalRequest) {
      throw new InAppAgentRunInitError(
        "Approval request not found in conversation history",
      );
    }

    const agentInput: AgUiRunAgentInput = {
      threadId: conversation.id,
      runId,
      state: null,
      messages: [...replayMessages],
      tools: [],
      context: request.context,
      forwardedProps:
        request.kind === "approvalDecision" && approvalRequest
          ? {
              command: {
                resume: {
                  approved: request.approved,
                  continuationNumber: request.continuationNumber ?? 1,
                  ...(request.rootRunId
                    ? { rootRunId: request.rootRunId }
                    : {}),
                  ...(request.traceStartedAt
                    ? { traceStartedAt: request.traceStartedAt }
                    : {}),
                  ...(request.approvalRequestedAt
                    ? { approvalRequestedAt: request.approvalRequestedAt }
                    : {}),
                  approvalDecidedAt: run.createdAt.toISOString(),
                  approvalRequest,
                  ...(request.toolInputs
                    ? { toolInputs: request.toolInputs }
                    : {}),
                },
              },
            }
          : {},
    };

    isApprovedContinuation =
      request.kind === "approvalDecision" && request.approved;
    const approvedMcpToolNames = isApprovedContinuation
      ? getInAppAgentApprovedMcpToolNames(approvalRequest)
      : [];

    // Rebuild each run so grants invalidated by role changes drop out.
    const toolPolicy =
      automation?.toolPolicy ??
      createInAppAgentToolPolicy({
        userAccess: { projectRole: access.projectRole },
        alwaysAllowedTools: conversation.alwaysAllowedTools,
      });

    const allowedToolNames = getInAppAgentMcpAllowedToolNames(
      toolPolicy,
      approvedMcpToolNames,
    );
    const runOverride =
      allowedToolNames.length > 0
        ? await createInAppAgentMcpRunOverride({
            toolNames: allowedToolNames,
          })
        : undefined;

    // ---- Sandbox (session created/resumed lazily per tool call). ----
    const sandboxProviderType = getDefaultInAppAgentSandboxProviderType();
    const sandboxProvider =
      sandboxProviderType === null
        ? undefined
        : await createInAppAgentSandboxProvider(sandboxProviderType);

    if (sandboxProviderType === "dangerous-docker" && sandboxProvider) {
      logger.warn(
        "Using dangerous-docker in-app agent sandbox provider. This is for local development only.",
      );
    }

    const sandboxToolCallFiles =
      createSandboxToolCallFileAccumulator(conversationEvents);
    const sandboxState = sandboxProvider
      ? await createInAppAgentSandbox({
          conversationId: conversation.id,
          projectId,
          providerSessionId: conversation.providerSessionId,
          provider: sandboxProvider,
          getToolCallFiles: async () => sandboxToolCallFiles.getFiles(),
          saveState: async (state) => {
            await prisma.inAppAgentConversation.update({
              where: { id_projectId: { id: conversation.id, projectId } },
              data: state,
            });
          },
        })
      : undefined;

    if (automation && abortController.signal.aborted) {
      throw new InAppAgentRunInitError("Halo automation was interrupted");
    }

    // Link the key atomically to prevent orphan credentials.
    mcpApiKey = await prisma.$transaction(async (tx) => {
      if (automation) {
        await tx.$queryRaw`SELECT id FROM halo_automation_runs WHERE id = ${automation.run.id} FOR UPDATE`;
        await tx.$queryRaw`SELECT id FROM in_app_agent_runs WHERE id = ${runId} AND project_id = ${projectId} FOR UPDATE`;
        await assertHaloAutomationLease(tx, projectId, automation.run.id);
      }
      const key = await createTemporaryMcpKey(tx, {
        orgId: project.orgId,
        projectId,
        userId: automation ? null : triggeredByUserId,
        name: inAppAgentApiKeyName,
        expiresAt: new Date(
          automation?.deadline ??
            (run.claimedAt ?? run.createdAt).getTime() +
              IN_APP_AGENT_RUN_MAX_DURATION_MS,
        ),
      });

      await tx.inAppAgentRun.updateMany({
        where: { id: runId, projectId },
        data: { mcpApiKeyId: key.id },
      });

      return { id: key.id, publicKey: key.publicKey, secretKey: key.secretKey };
    });

    // ---- Run the loop; persistence via onEvent, no consumer for the SSE text. ----
    const pendingPersistedEvents: AgUiEvent[] = [];
    const flushPersistedRunEvents = (
      finish?: Parameters<typeof flushPendingRunEvents>[0]["finish"],
    ) =>
      flushPendingRunEvents({
        prisma,
        projectId,
        conversationId: conversation.id,
        runId,
        automationRunId,
        pendingEvents: pendingPersistedEvents,
        finish,
      });

    let interruptRequest: InAppAgentToolApprovalRequest | undefined;

    const enabledNotificationDestinations: EnabledAutomationNotificationDestination[] =
      automation
        ? (
            await prisma.haloAutomationNotificationDestination.findMany({
              where: {
                automationId: automation.automation.id,
                enabled: true,
              },
              orderBy: { createdAt: "asc" },
              select: { id: true, type: true, config: true },
            })
          ).flatMap((dest) => {
            if (dest.type === "SLACK") {
              const parsed =
                HaloAutomationSlackDestinationConfigSchema.safeParse(
                  dest.config,
                );
              if (!parsed.success) return [];
              return [
                {
                  id: dest.id,
                  type: dest.type,
                  channelName: parsed.data.channelName,
                },
              ];
            }
            return [];
          })
        : [];

    const automationNotificationTool =
      automation && enabledNotificationDestinations.length > 0
        ? createAutomationNotificationTool({
            projectId,
            automationRunId: automation.run.id,
            ownerUserId: automation.ownerUserId,
            destinations: enabledNotificationDestinations,
          })
        : undefined;
    const automationNotificationInstruction =
      automation && enabledNotificationDestinations.length > 0
        ? formatAutomationNotificationInstruction(
            enabledNotificationDestinations,
          )
        : undefined;

    const execution = {
      input: agentInput,
      signal: abortController.signal,
      options: {
        ...(automation
          ? {
              automation: {
                assertActive: async () => {
                  await assertHaloAutomationLease(
                    prisma,
                    projectId,
                    automation.run.id,
                  );
                  await authorizeHaloAutomationTools(
                    prisma,
                    projectId,
                    automation.run.id,
                  );
                },
                ...(automationNotificationTool
                  ? { notificationTool: automationNotificationTool }
                  : {}),
                ...(automationNotificationInstruction
                  ? {
                      notificationInstruction:
                        automationNotificationInstruction,
                    }
                  : {}),
              },
            }
          : {}),
        onEvent: async (event) => {
          const parsedInterrupt = parseInAppAgentInterruptEvent(event);

          if (parsedInterrupt) {
            if (automation) {
              throw new Error("Halo automations cannot request approval");
            }
            // Background approvals live on the run row + this persisted raw
            // interrupt event (no side table). toPersistableAgentEvent drops
            // CUSTOM events, so the row is pushed directly; the message
            // accumulators skip CUSTOM rows, so replay/display are unchanged.
            interruptRequest = parsedInterrupt;
            pendingPersistedEvents.push(event);
            return;
          }

          const persistedEvent = toPersistableAgentEvent(event);

          if (!persistedEvent || persistedEvent.type === "RUN_STARTED") {
            return;
          }

          // The flag flips only when the result event is queued for
          // persistence — deliberately NOT via onApprovedToolCallExecuted,
          // which fires at execution time, before the adapter
          // teardown/recreate window in which a crash would leave the
          // executed mutation unrecorded.
          if (
            persistedEvent.type === "TOOL_CALL_RESULT" &&
            persistedEvent.toolCallId === approvalRequest?.toolCallId
          ) {
            approvedToolResultPersisted = true;
          }

          pendingPersistedEvents.push(persistedEvent);

          if (persistedEvent.type === "TOOL_CALL_START") {
            const toolCallId =
              typeof persistedEvent.toolCallId === "string"
                ? persistedEvent.toolCallId
                : undefined;
            const toolName =
              typeof persistedEvent.toolCallName === "string"
                ? persistedEvent.toolCallName
                : undefined;
            const sidecar =
              toolCallId && toolName
                ? buildInAppAgentToolApprovalSidecar({
                    toolCallId,
                    toolName,
                    policy: toolPolicy,
                    humanApprovedToolCallId: isApprovedContinuation
                      ? approvalRequest?.toolCallId
                      : undefined,
                  })
                : undefined;

            if (sidecar) {
              pendingPersistedEvents.push(sidecar);
            }
          }

          sandboxToolCallFiles.processEvent({
            event: persistedEvent,
            runId,
            createdAt: new Date(),
          });

          if (!shouldFlushPersistedEvent(persistedEvent)) {
            return;
          }

          return flushPersistedRunEvents();
        },
        onMcpToolCallCompleted: sandboxToolCallFiles.processToolCall,
        onComplete: async (outcome) => {
          // Truncation lands on run.completed via the error code below, but that
          // only counts turns wrap-up failed to rescue. Counting every turn that
          // reached the cap is what shows the cap becoming binding before users
          // see a cut-off answer.
          if (outcome?.reachedStepLimit) {
            recordIncrement("langfuse.in_app_agent.step_limit_reached", 1);
          }
          if (outcome?.truncatedByOutputLimit) {
            recordIncrement("langfuse.in_app_agent.output_limit_reached", 1);
          }

          const finish = interruptRequest
            ? { status: InAppAgentRunStatus.AWAITING_APPROVAL as const }
            : resolveCompletedRunFinish(outcome);
          await flushPersistedRunEvents(finish);

          if (automation && !interruptRequest) {
            if (finish.status === InAppAgentRunStatus.SUCCEEDED) {
              const pendingNotification =
                await prisma.haloAutomationRunNotification.findFirst({
                  where: {
                    automationRunId: automation.run.id,
                    status: "PENDING",
                  },
                  select: { id: true },
                });
              if (pendingNotification) {
                const queue = HaloAutomationNotificationQueue.getInstance();
                if (queue) {
                  try {
                    await queue.add(
                      QueueJobs.HaloAutomationNotificationJob,
                      {
                        id: pendingNotification.id,
                        timestamp: new Date(),
                        name: QueueJobs.HaloAutomationNotificationJob,
                        payload: {
                          projectId,
                          automationRunId: automation.run.id,
                        },
                      },
                      {
                        jobId: `halo-automation-notification-${automation.run.id}`,
                      },
                    );
                  } catch (enqueueError) {
                    logger.error(
                      "Failed to enqueue automation notification; marking FAILED",
                      {
                        error: enqueueError,
                        projectId,
                        automationRunId: automation.run.id,
                        notificationId: pendingNotification.id,
                      },
                    );
                    await prisma.haloAutomationRunNotification.updateMany({
                      where: {
                        id: pendingNotification.id,
                        status: "PENDING",
                      },
                      data: { status: "FAILED" },
                    });
                  }
                } else {
                  logger.error(
                    "HaloAutomationNotificationQueue unavailable; marking automation notification FAILED",
                    {
                      projectId,
                      automationRunId: automation.run.id,
                      notificationId: pendingNotification.id,
                    },
                  );
                  await prisma.haloAutomationRunNotification.updateMany({
                    where: {
                      id: pendingNotification.id,
                      status: "PENDING",
                    },
                    data: { status: "FAILED" },
                  });
                }
              }
            } else {
              await prisma.haloAutomationRunNotification.updateMany({
                where: {
                  automationRunId: automation.run.id,
                  status: "PENDING",
                },
                data: { status: "FAILED" },
              });
            }
          }
        },
        onAbort: async () => {
          const reason = abortController.signal.reason as AbortReason;

          if (reason === "fenced") {
            // The run was reconciled away; its outcome is already recorded
            // and this worker lost ownership — no terminal CAS.
            return;
          }

          if (reason === "cancelled") {
            // The unrecorded-outcome window is cause-agnostic: a cancel can
            // interrupt an approved mutation mid-flight just like a deploy,
            // and recording plain CANCELLED would read as "nothing happened".
            const unknownOutcome = failureCode();

            await flushPersistedRunEvents(
              unknownOutcome
                ? { status: InAppAgentRunStatus.FAILED, ...unknownOutcome }
                : {
                    status: InAppAgentRunStatus.CANCELLED,
                    errorCode: InAppAgentRunErrorCode.CANCELLED,
                    errorMessage: "Run cancelled by user request",
                  },
            );
            if (automation) {
              await prisma.haloAutomationRunNotification.updateMany({
                where: {
                  automationRunId: automation.run.id,
                  status: "PENDING",
                },
                data: { status: "FAILED" },
              });
            }
            return;
          }

          await flushPersistedRunEvents({
            status: InAppAgentRunStatus.FAILED,
            ...(failureCode() ?? {
              errorCode: InAppAgentRunErrorCode.WORKER_SHUTDOWN,
              errorMessage: "The run was interrupted by a deploy",
            }),
          });
          if (automation) {
            await prisma.haloAutomationRunNotification.updateMany({
              where: {
                automationRunId: automation.run.id,
                status: "PENDING",
              },
              data: { status: "FAILED" },
            });
          }
        },
        onError: async (error) => {
          // The loop may close the stream after this callback instead of
          // erroring it. Mark the job span now so Datadog APM status:error
          // still has @error.message after we ACK the BullMQ job.
          traceException(error);
          await flushPersistedRunEvents({
            status: InAppAgentRunStatus.FAILED,
            ...(failureCode() ?? {
              errorCode: InAppAgentRunErrorCode.AGENT_ERROR,
              errorMessage:
                error instanceof Error ? error.message : "Unknown agent error",
            }),
          });
          if (automation) {
            await prisma.haloAutomationRunNotification.updateMany({
              where: {
                automationRunId: automation.run.id,
                status: "PENDING",
              },
              data: { status: "FAILED" },
            });
          }
        },
        onFinish: async () => {
          await cleanupMcpApiKeyLogged();
          await sandboxState?.onTurnEnded();
        },
        model: modelConfig,
        ...(awsProfile ? { awsProfile } : {}),
        langfuseMcp: {
          url: getLangfuseMcpUrl(),
          publicKey: mcpApiKey.publicKey,
          secretKey: mcpApiKey.secretKey,
          toolPolicy,
          runOverride,
        },
        productUrl: {
          projectId,
          isV4Enabled: access.v4BetaEnabled,
        },
        ...getInAppAgentPromptAndSkills(abortController.signal),
        langfuseTracing: buildTracingConfig({
          aiTelemetryEnabled: project.organization.aiTelemetryEnabled,
          projectId,
          conversationId: conversation.id,
          runId,
          runStartedAt: run.claimedAt ?? run.createdAt,
          user: {
            id: triggeredByUserId,
            email: access.email,
            projectRole: access.projectRole,
          },
        }),
        sandbox: sandboxState?.sandbox,
        // History still shows this agent's own earlier writes, so it needs telling.
        sandboxWorkspaceWasReset: sandboxState?.workspaceWasReset,
      },
    } satisfies Parameters<typeof executeAgentRun>[0];
    if (automation && abortController.signal.aborted) {
      throw new InAppAgentRunInitError("Halo automation was interrupted");
    }
    await executeAgentRun(execution, () => {
      agentLoopStarted = true;
    });
  } catch (error) {
    // Two classes land here: pre-loop failures (revalidation, input build,
    // key minting) and loop failures surfaced through the errored stream
    // after tracing flush, onError, and onFinish. finishClaimedRun is
    // idempotent, so a second write is a no-op if onError already recorded
    // FAILED. Both writers classify identically: the durability check first,
    // then agent_error for loop-phase failures and init_failed only before
    // the loop existed.
    const errorCode = (() => {
      if (automation && abortController.signal.reason === "worker_shutdown") {
        return InAppAgentRunErrorCode.WORKER_SHUTDOWN;
      }
      return agentLoopStarted
        ? InAppAgentRunErrorCode.AGENT_ERROR
        : InAppAgentRunErrorCode.INIT_FAILED;
    })();
    const finish = {
      status: InAppAgentRunStatus.FAILED as const,
      ...(failureCode() ?? {
        errorCode,
        errorMessage:
          error instanceof Error
            ? error.message
            : "Agent initialization failed",
      }),
    };
    if (automation && abortController.signal.reason !== "fenced") {
      await flushPendingRunEvents({
        prisma,
        projectId,
        conversationId: run.conversationId,
        runId,
        automationRunId,
        pendingEvents: [],
        finish,
      });
    } else if (!automation) {
      await finishClaimedRun({ prisma, projectId, runId, ...finish });
    }
    await cleanupMcpApiKeyLogged();
    // Terminal persist succeeded; ACK so the job does not sit in the DLQ.
    // Loop failures used to rethrow. Record the APM error without failing
    // the BullMQ job. Init failures were already ACK'd and stay off
    // Error Tracking.
    if (!(error instanceof InAppAgentRunInitError)) {
      traceException(error);
    }
  } finally {
    clearInterval(heartbeatTimer);
    if (deadlineTimer) clearTimeout(deadlineTimer);
    activeRunAborts.delete(abortController);
  }
}

async function resolveUserProjectAccess(params: {
  userId: string;
  projectId: string;
  orgId: string;
  authorizedByAutomation: boolean;
}): Promise<{
  projectRole: Role;
  email: string | null;
  v4BetaEnabled: boolean;
} | null> {
  const user = await prisma.user.findUnique({
    where: { id: params.userId },
    select: { id: true, email: true, v4BetaEnabled: true },
  });

  if (!user) return null;

  const orgMembership = await prisma.organizationMembership.findFirst({
    where: { userId: params.userId, orgId: params.orgId },
  });

  if (!orgMembership) return null;

  const projectMembership = await prisma.projectMembership.findFirst({
    where: {
      userId: params.userId,
      projectId: params.projectId,
      orgMembershipId: orgMembership.id,
    },
  });

  const projectRole = projectMembership?.role ?? orgMembership.role;

  if (
    !params.authorizedByAutomation &&
    !hasProjectAccessByRole({ role: projectRole, scope: "project:read" })
  )
    return null;

  return {
    projectRole,
    email: user.email,
    v4BetaEnabled: user.v4BetaEnabled,
  };
}

function resolveCompletedRunFinish(outcome?: {
  truncatedByStepLimit: boolean;
  truncatedByOutputLimit: boolean;
}): NonNullable<Parameters<typeof flushPendingRunEvents>[0]["finish"]> {
  if (outcome?.truncatedByOutputLimit) {
    return {
      status: InAppAgentRunStatus.SUCCEEDED,
      errorCode: InAppAgentRunErrorCode.OUTPUT_LIMIT,
      errorMessage:
        "The response hit the model's output-token limit before a final answer",
    };
  }
  if (outcome?.truncatedByStepLimit) {
    return {
      status: InAppAgentRunStatus.SUCCEEDED,
      errorCode: InAppAgentRunErrorCode.STEP_LIMIT,
      errorMessage: "The run reached the step limit before a final answer",
    };
  }
  return { status: InAppAgentRunStatus.SUCCEEDED };
}

function findPersistedApprovalRequest(
  events: readonly PersistedConversationEvent[],
  request: Extract<InAppAgentRunRequest, { kind: "approvalDecision" }>,
): InAppAgentToolApprovalRequest | undefined {
  // Zero-trust: the decision mutation stores only IDs; tool name and args are
  // read back from the interrupt event the parent run persisted.
  for (const { event, runId } of events) {
    if (runId !== request.parentRunId) continue;

    const approvalRequest = parseInAppAgentInterruptEvent(event);

    if (approvalRequest?.toolCallId === request.toolCallId) {
      return approvalRequest;
    }
  }

  return undefined;
}

function getLangfuseMcpUrl(): string {
  const url = resolveLangfuseMcpUrl({
    mcpBaseUrl: env.LANGFUSE_MCP_BASE_URL,
    nextAuthUrl: env.NEXTAUTH_URL,
  });

  if (!url) {
    throw new InAppAgentRunInitError(
      "LANGFUSE_MCP_BASE_URL or NEXTAUTH_URL must be configured to derive the MCP endpoint",
    );
  }

  return url;
}

function buildTracingConfig(params: {
  aiTelemetryEnabled: boolean;
  projectId: string;
  conversationId: string;
  runId: string;
  runStartedAt: Date;
  user: {
    id: string;
    email: string | null;
    projectRole?: Role;
  };
}) {
  if (!params.aiTelemetryEnabled) {
    return undefined;
  }

  const traceSinkParams = getLangfuseAITraceSinkParams({
    feature: "in-app-agent",
    projectId: params.projectId,
    traceId: getInAppAgentInstrumentationTraceId(params.runId),
    traceName: "agent-turn",
    userId: params.user.id,
    metadata: {
      langfuse_ai_feature: "in-app-agent",
      langfuse_user_id: params.user.id,
      langfuse_project_id: params.projectId,
      conversation_id: params.conversationId,
      run_id: params.runId,
      cloud_region: env.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION,
      execution_runtime: "worker",
    },
  });

  return traceSinkParams
    ? {
        targetProjectId: traceSinkParams.targetProjectId,
        environment: traceSinkParams.environment,
        runId: params.runId,
        runStartedAt: params.runStartedAt,
        user: {
          id: params.user.id,
          email: params.user.email,
          projectRole: params.user.projectRole,
        },
        metadata: traceSinkParams.metadata ?? {},
      }
    : undefined;
}
