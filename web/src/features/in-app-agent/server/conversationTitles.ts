import { EventType } from "@ag-ui/core";

import { parseAgUiMessages } from "@langfuse/shared/in-app-agent";
import { Prisma, type PrismaClient } from "@langfuse/shared/src/db";

import { getFirstQuestion } from "@/src/features/in-app-agent/lib/conversationDisplayTitle";

/** First question of each given conversation, keyed by conversation id. */
export async function getFirstQuestions(params: {
  prisma: PrismaClient;
  projectId: string;
  conversationIds: string[];
}): Promise<Map<string, string>> {
  if (params.conversationIds.length === 0) {
    return new Map();
  }

  // Per conversation, the messages of its earliest run that has a user
  // message. That run opens the conversation, so each lookup reads one event.
  const rows = await params.prisma.$queryRaw<
    Array<{ conversation_id: string; messages: unknown }>
  >(Prisma.sql`
    SELECT ids.conversation_id, first_run.messages
    FROM unnest(${params.conversationIds}::text[]) AS ids(conversation_id)
    CROSS JOIN LATERAL (
      SELECT event -> 'input' -> 'messages' AS messages
      FROM in_app_agent_events
      WHERE project_id = ${params.projectId}
        AND conversation_id = ids.conversation_id
        AND type = ${EventType.RUN_STARTED}
        AND (event -> 'input' -> 'messages') @> '[{"role": "user"}]'::jsonb
      ORDER BY sequence_number ASC
      LIMIT 1
    ) AS first_run
  `);

  return new Map(
    rows.flatMap((row) => {
      const question = Array.isArray(row.messages)
        ? getFirstQuestion(parseAgUiMessages(row.messages))
        : null;

      return question ? [[row.conversation_id, question] as const] : [];
    }),
  );
}
