/**
 * Halo turns as MCP tasks. A task's reference is the run that started the
 * turn; approving one of Halo's writes continues the turn in a new run of the
 * same conversation, which the task follows.
 */

import type { McpTaskKind, McpTaskState } from "../../core/tasks";
import { cancelHaloTurn, getHaloTurn, type HaloTurn } from "./haloRuns";

export const haloTaskKind: McpTaskKind = {
  name: "halo",
  action: "project:read",
  ttlMs: 24 * 60 * 60 * 1_000,
  pollIntervalMs: 3_000,
  get: async (context, runId) =>
    toHaloTaskState(await getHaloTurn(context, runId)),
  cancel: cancelHaloTurn,
};

function toHaloTaskState(turn: HaloTurn): McpTaskState {
  const times = { createdAt: turn.createdAt, lastUpdatedAt: turn.updatedAt };
  switch (turn.status) {
    case "working":
      return {
        ...times,
        status: "working",
        statusMessage:
          turn.toolCalls.length > 0
            ? `Halo is working (last step: ${turn.toolCalls.at(-1)}).`
            : "Halo is working.",
      };
    // Approvals are decided in the Langfuse UI, so the task keeps working
    // rather than asking the client for input.
    case "awaiting_approval":
      return {
        ...times,
        status: "working",
        statusMessage: `Halo is waiting for approval of ${turn.pendingApprovals.join(", ")}. Approve or reject it in Langfuse: ${turn.url}`,
      };
    case "completed":
      return {
        ...times,
        status: "completed",
        statusMessage: "Halo answered.",
        result: {
          content: [
            { type: "text", text: turn.reply || "(Halo sent no text.)" },
            {
              type: "text",
              text: JSON.stringify({
                conversationId: turn.conversationId,
                url: turn.url,
                toolCalls: turn.toolCalls,
              }),
            },
          ],
        },
      };
    case "failed": {
      const error = turn.error ?? "Halo couldn't finish.";
      return { ...times, status: "failed", statusMessage: error, error };
    }
    case "cancelled":
      return { ...times, status: "cancelled", statusMessage: "Halo stopped." };
  }
}
