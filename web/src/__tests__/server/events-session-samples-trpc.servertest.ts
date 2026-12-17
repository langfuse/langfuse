import { randomUUID } from "node:crypto";
import type { FilterState } from "@langfuse/shared";
import {
  createEvent,
  createEventsCh,
  createOrgProjectAndApiKey,
} from "@langfuse/shared/src/server";
import { describe, expect, it } from "vitest";
import { appRouter } from "@/src/server/api/root";
import { createInnerTRPCContext } from "@/src/server/api/trpc";
import { testFeatureFlags } from "@/src/__tests__/fixtures/feature-flags";
import { createSession } from "@/src/__tests__/fixtures/session-factory";

const HOUR_MS = 3_600_000;

describe("events.sessionSamples", () => {
  it("selects a session only when one observation meets every condition", async () => {
    const { project, org } = await createOrgProjectAndApiKey();
    const projectId = project.id;
    const now = Date.now();
    const observation = (
      sessionId: string,
      type: "GENERATION" | "SPAN",
      name: string,
      startMs: number,
    ) => {
      const id = randomUUID();
      return createEvent({
        id,
        span_id: id,
        trace_id: randomUUID(),
        project_id: projectId,
        session_id: sessionId,
        type,
        name,
        start_time: startMs * 1000,
        event_ts: startMs * 1000,
      });
    };
    const splitSession = randomUUID();
    const matchingSession = randomUUID();
    const matchStart = now - 2 * HOUR_MS;
    await createEventsCh([
      observation(splitSession, "GENERATION", "chat", now - HOUR_MS),
      observation(splitSession, "SPAN", "plan", now - HOUR_MS),
      observation(matchingSession, "SPAN", "setup", now - 3 * HOUR_MS),
      observation(matchingSession, "GENERATION", "plan", matchStart),
    ]);
    const filter: FilterState = [
      {
        column: "type",
        type: "stringOptions",
        operator: "any of",
        value: ["GENERATION"],
      },
      {
        column: "name",
        type: "stringOptions",
        operator: "any of",
        value: ["plan"],
      },
    ];
    const session = createSession({
      user: {
        featureFlags: testFeatureFlags({ sessionTranscriptEvals: true }),
      },
      organizations: [
        {
          id: org.id,
          role: "ADMIN",
          projects: [{ id: projectId, sessionEvalsEnabled: true }],
        },
      ],
    });
    const caller = appRouter.createCaller(
      createInnerTRPCContext({ session, headers: {} }),
    );

    await expect(
      caller.events.sessionSamples({
        projectId,
        filter,
        fromTimestamp: new Date(now - 24 * HOUR_MS),
        toTimestamp: new Date(now),
        limit: 10,
      }),
    ).resolves.toEqual([
      { sessionId: matchingSession, timestamp: new Date(matchStart) },
    ]);
  });
});
