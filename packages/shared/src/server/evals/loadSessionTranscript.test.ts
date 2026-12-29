import { beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ read: vi.fn() }));
vi.mock("../repositories/events", () => ({
  getObservationsWithIOForSessionFromEvents: mocks.read,
}));

import { TRANSCRIPT_MAX_CHARACTERS } from "../eventsDispatch/storage";
import { loadSessionTranscript } from "./loadSessionTranscript";

const session = {
  projectId: "project",
  sessionId: "session",
  timestamp: new Date(0),
};

/** One turn per trace; every trace reuses the same observation IDs. */
const turn = (traceId: string, start: number, toolOutput: unknown) => {
  const generation = {
    id: "generation",
    traceId,
    type: "GENERATION",
    name: "chat",
    parentObservationId: null,
    environment: "default",
    startTime: new Date(start),
    endTime: new Date(start + 1),
    input: [{ role: "user", content: `Question in ${traceId}` }],
    output: {
      role: "assistant",
      tool_calls: [
        {
          id: `call-${traceId}`,
          type: "function",
          function: { name: "search", arguments: "{}" },
        },
      ],
    },
    metadata: {},
    level: "DEFAULT",
    statusMessage: null,
  };
  return [
    generation,
    {
      ...generation,
      id: "tool",
      type: "TOOL",
      name: "search",
      parentObservationId: generation.id,
      startTime: new Date(start + 2),
      input: {},
      output: toolOutput,
    },
  ];
};

beforeEach(() => {
  mocks.read.mockReset();
});

it("assembles one transcript across a session's traces in start order", async () => {
  mocks.read.mockResolvedValue({
    observations: [
      ...turn("trace-b", 10, {
        role: "tool",
        tool_call_id: "call-trace-b",
        content: "Miss",
      }),
      ...turn("trace-a", 0, {
        role: "tool",
        tool_call_id: "call-trace-a",
        content: "Hit",
      }),
    ],
  });

  const result = await loadSessionTranscript(session);

  expect(mocks.read).toHaveBeenCalledExactlyOnceWith(session);
  expect(result.unavailableReason).toBeNull();
  const messages = result.transcript!.threads.flatMap(
    (thread) => thread.currentTurn.messages,
  );
  expect(messages.map(({ traceId, role }) => ({ traceId, role }))).toEqual([
    { traceId: "trace-a", role: "user" },
    { traceId: "trace-a", role: "assistant" },
    { traceId: "trace-a", role: "tool" },
    { traceId: "trace-b", role: "user" },
    { traceId: "trace-b", role: "assistant" },
    { traceId: "trace-b", role: "tool" },
  ]);
});

it.each([
  {
    name: "a session the read refuses for its observation count",
    read: { unavailableReason: "too_many_observations" },
    reason: "too_many_observations",
  },
  {
    name: "a session the read refuses for its size",
    read: { unavailableReason: "too_large" },
    reason: "too_large",
  },
  {
    name: "a session without messages",
    read: { observations: [] },
    reason: "no_messages",
  },
  {
    name: "a transcript over the character limit",
    read: {
      observations: [
        {
          ...turn("trace", 0, null)[0],
          input: "x".repeat(TRANSCRIPT_MAX_CHARACTERS + 1),
        },
      ],
    },
    reason: "too_large",
    jsonLength: expect.any(Number),
  },
])("returns no transcript for $name", async ({ read, reason, jsonLength }) => {
  mocks.read.mockResolvedValue(read);
  await expect(loadSessionTranscript(session)).resolves.toEqual({
    transcript: null,
    unavailableReason: reason,
    jsonLength,
  });
});
