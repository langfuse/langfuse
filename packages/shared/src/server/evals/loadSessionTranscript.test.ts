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
const turn = (
  traceId: string,
  start: number,
  tool: { output: unknown; level: string; statusMessage: string | null },
) => {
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
      ...tool,
    },
  ];
};

beforeEach(() => {
  mocks.read.mockReset();
});

it("assembles one transcript across a session's traces, keeping each trace's tool status", async () => {
  mocks.read.mockResolvedValue({
    observations: [
      ...turn("trace-b", 10, {
        output: null,
        level: "ERROR",
        statusMessage: "Search failed",
      }),
      ...turn("trace-a", 0, {
        output: { role: "tool", tool_call_id: "call-trace-a", content: "Hit" },
        level: "WARNING",
        statusMessage: "Search was slow",
      }),
    ],
  });

  const result = await loadSessionTranscript(session);

  expect(mocks.read).toHaveBeenCalledExactlyOnceWith(session);
  expect(result.unavailableReason).toBeNull();
  const messages = result.transcript!.threads.flatMap(
    (thread) => thread.currentTurn.messages,
  );
  expect(
    messages.map(({ traceId, role, level, statusMessage }) => ({
      traceId,
      role,
      level,
      statusMessage,
    })),
  ).toEqual([
    { traceId: "trace-a", role: "user" },
    { traceId: "trace-a", role: "assistant" },
    {
      traceId: "trace-a",
      role: "tool",
      level: "WARNING",
      statusMessage: "Search was slow",
    },
    { traceId: "trace-b", role: "user" },
    { traceId: "trace-b", role: "assistant" },
    {
      traceId: "trace-b",
      role: "tool",
      level: "ERROR",
      statusMessage: "Search failed",
    },
  ]);
});

it("takes a repeated tool observation's status from the version it assembles", async () => {
  const [generation, tool] = turn("trace", 0, {
    output: { role: "tool", tool_call_id: "call-trace", content: "Hit" },
    level: "WARNING",
    statusMessage: "Search was slow",
  });
  mocks.read.mockResolvedValue({
    observations: [
      generation,
      tool,
      { ...tool, level: "DEFAULT", statusMessage: null },
    ],
  });

  const { transcript } = await loadSessionTranscript(session);

  const toolMessages = transcript!.threads
    .flatMap((thread) => thread.currentTurn.messages)
    .filter((message) => message.role === "tool");
  expect(toolMessages).toMatchObject([
    { level: "WARNING", statusMessage: "Search was slow" },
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
          ...turn("trace", 0, {
            output: null,
            level: "DEFAULT",
            statusMessage: null,
          })[0],
          input: "x".repeat(TRANSCRIPT_MAX_CHARACTERS + 1),
        },
      ],
    },
    reason: "too_large",
  },
  {
    name: "a transcript over the character limit only with its tool status",
    read: {
      observations: turn("trace", 0, {
        output: null,
        level: "ERROR",
        statusMessage: "x".repeat(TRANSCRIPT_MAX_CHARACTERS),
      }),
    },
    reason: "too_large",
  },
])("returns no transcript for $name", async ({ read, reason }) => {
  mocks.read.mockResolvedValue(read);
  await expect(loadSessionTranscript(session)).resolves.toEqual({
    transcript: null,
    unavailableReason: reason,
  });
});
