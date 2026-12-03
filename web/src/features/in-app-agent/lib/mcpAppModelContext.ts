import type { AgUiContext } from "@langfuse/shared/in-app-agent";
import { MCP_APP_CONTEXT_DESCRIPTION } from "@/src/features/in-app-agent/context";

/**
 * Model context MCP App views asked the host to add (`ui/update-model-
 * context`), per conversation and app. Each update replaces that app's
 * previous one, as the spec says; the next turn takes and clears them all.
 */
const pendingByConversation = new Map<string, Map<string, string>>();

export function setMcpAppModelContext(params: {
  conversationId: string;
  toolCallId: string;
  text: string | null;
}) {
  const pending =
    pendingByConversation.get(params.conversationId) ??
    new Map<string, string>();
  if (params.text) {
    pending.set(params.toolCallId, params.text);
  } else {
    pending.delete(params.toolCallId);
  }
  pendingByConversation.set(params.conversationId, pending);
}

export function takeMcpAppModelContext(
  conversationId: string | null | undefined,
): AgUiContext {
  if (!conversationId) {
    return [];
  }

  const pending = pendingByConversation.get(conversationId);
  pendingByConversation.delete(conversationId);
  return [...(pending?.values() ?? [])].map((value) => ({
    description: MCP_APP_CONTEXT_DESCRIPTION,
    value,
  }));
}
