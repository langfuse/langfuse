import { beforeEach, expect, it, vi } from "vitest";
import {
  extractTranscriptEvalVariables,
  TRACE_TRANSCRIPT_EVAL_COLUMN,
} from "@langfuse/shared";
import {
  assembleTranscriptContext,
  MAX_OBSERVATIONS_PER_TRACE,
  orderObservations,
  serializeTraceTranscriptInputs,
  type CodeEvalTraceThread,
} from "@langfuse/shared/src/server";
import type { TranscriptObservation } from "@langfuse/shared/src/server/transcript/types";
import type { ToolResultPart } from "@langfuse/shared/src/utils/normalized-io";
import { loadTraceTranscript } from "@/src/features/events/server/loadTraceTranscript";
import { groupTranscriptMessages } from "@/src/features/sessions/components/ConnectedModernSessionBodyTimeline/components/ConnectedSessionConversationTimeline/fns/groupTranscriptMessages";

const mocks = vi.hoisted(() => ({
  observations: vi.fn(),
  root: vi.fn(),
}));
vi.mock(import("@langfuse/shared/src/server"), async (importOriginal) => ({
  ...(await importOriginal()),
  getObservationsForTraceFromEventsTable: mocks.observations,
  getObservationByIdFromEventsTable: mocks.root,
}));
const traceSource = {
  projectId: "project",
  traceId: "trace",
  timestamp: new Date(0),
};
const trace = { ...traceSource, context: "other" as const };
const filteredToolSession = {
  ...traceSource,
  context: "session",
  filter: [{ column: "type", type: "string", operator: "=", value: "TOOL" }],
} satisfies Parameters<typeof loadTraceTranscript>[0];
beforeEach(() => {
  mocks.observations.mockReset();
  mocks.root.mockReset();
});

const threadsMapping = [
  {
    templateVariable: "threads",
    selectedColumnId: TRACE_TRANSCRIPT_EVAL_COLUMN,
  },
];

async function evaluateTrace(
  observations: TranscriptObservation[],
  mapping: Parameters<
    typeof extractTranscriptEvalVariables
  >[1] = threadsMapping,
) {
  mocks.observations.mockResolvedValue({
    observations,
    totalCount: observations.length,
  });
  const { transcript: preview } = await loadTraceTranscript({
    ...traceSource,
    context: "evaluation",
  });
  const worker = assembleTranscriptContext(orderObservations(observations));
  const { json } = serializeTraceTranscriptInputs({
    transcript: worker?.transcript ?? null,
    executionIssues: worker?.executionIssues ?? [],
    traceContext: {
      sessionId: null,
      traceTimestamp: trace.timestamp.toISOString(),
      environment: "default",
      traceName: null,
    },
  });
  return {
    preview,
    worker,
    previewVariables: extractTranscriptEvalVariables(preview?.threads, mapping),
    workerVariables: extractTranscriptEvalVariables(
      JSON.parse(json).transcript?.threads,
      mapping,
    ),
  };
}

function toolMessages(
  extracted: ReturnType<typeof extractTranscriptEvalVariables>,
) {
  if (!extracted.ok) throw new Error(extracted.error);
  const threads = extracted.variables[0]?.value as CodeEvalTraceThread[];
  return threads.flatMap(({ messages }) =>
    messages.filter(
      ({ role, parts }) =>
        role === "tool" || parts.some(({ type }) => type === "tool-result"),
    ),
  );
}

function searchResultMessage(
  toolCallId: string,
  output: ToolResultPart["output"],
  isError?: boolean,
) {
  return {
    role: "tool",
    parts: [
      {
        type: "tool-result",
        toolCallId,
        toolName: "search",
        output,
        ...(isError !== undefined && { isError }),
      },
    ],
  };
}

const searchGeneration = {
  id: "generation",
  traceId: trace.traceId,
  type: "GENERATION",
  name: "generation",
  parentObservationId: null,
  startTime: new Date(0),
  endTime: new Date(1),
  input: [{ role: "user", content: "Run a tool" }],
  output: {
    role: "assistant",
    tool_calls: [
      {
        id: "call-1",
        type: "function",
        function: { name: "search", arguments: "{}" },
      },
    ],
  },
  metadata: {},
} satisfies TranscriptObservation;

const searchTool = {
  ...searchGeneration,
  id: "tool",
  type: "TOOL",
  name: "search",
  parentObservationId: searchGeneration.id,
  startTime: new Date(2),
  endTime: new Date(3),
  input: {},
  output: null,
  level: "ERROR",
  statusMessage: "Search unavailable",
  metadata: { callID: "conflicting" },
} satisfies TranscriptObservation;

it("rejects unsupported position filters before fetching observations", async () => {
  const filter = [
    {
      column: "positionInTrace",
      type: "positionInTrace" as const,
      operator: "=" as const,
      key: "nthFromStart" as const,
      value: 2,
    },
  ];
  await expect(
    loadTraceTranscript({
      ...traceSource,
      context: "session",
      filter,
    }),
  ).rejects.toThrow();
  expect(mocks.observations).not.toHaveBeenCalled();
});

it.each([
  ...(["ERROR", "WARNING"] as const).flatMap((level) =>
    [null, "", []].map((output) => ({
      level,
      statusMessage: searchTool.statusMessage,
      output,
    })),
  ),
  { level: "ERROR", statusMessage: null, output: null },
  { level: "WARNING", statusMessage: null, output: null },
  { level: "DEFAULT", statusMessage: searchTool.statusMessage, output: null },
] as const)(
  "retains tool status with empty output without metadata recovery: %j",
  async ({ level, statusMessage, output }) => {
    const tool = { ...searchTool, output, level, statusMessage };
    const observations = [searchGeneration, tool];
    const snapshot = structuredClone(observations);
    const { worker, previewVariables, workerVariables } =
      await evaluateTrace(observations);
    for (const context of ["session", "other"] as const) {
      const { transcript } = await loadTraceTranscript({
        ...traceSource,
        context,
      });
      const rows = groupTranscriptMessages(
        transcript!.threads[0]!.currentTurn.messages,
      );
      expect(rows.filter(({ type }) => type === "tool")).toMatchObject([
        {
          message: { observationId: tool.id, level, statusMessage },
          call: { toolCallId: "call-1" },
          result: {
            toolCallId: "call-1",
            output: { type: "json", value: null },
          },
        },
      ]);
    }
    expect(workerVariables).toStrictEqual(previewVariables);
    expect(toolMessages(workerVariables)).toStrictEqual([
      searchResultMessage(
        "call-1",
        { type: "json", value: null },
        level === "ERROR",
      ),
    ]);
    expect(worker?.executionIssues).toEqual(
      level === "ERROR" || (level === "WARNING" && statusMessage)
        ? [
            expect.objectContaining({
              observationId: tool.id,
              level,
              statusMessage,
            }),
          ]
        : [],
    );
    expect(observations).toEqual(snapshot);
  },
);

const replayedSearchGeneration = {
  ...searchGeneration,
  id: "follow-up",
  startTime: new Date(4),
  endTime: new Date(5),
  input: [
    ...searchGeneration.input,
    searchGeneration.output,
    {
      role: "tool",
      content: [
        {
          type: "tool-result",
          toolCallId: "call-1",
          toolName: "search",
          output: "Search timed out",
          isError: true,
        },
      ],
    },
  ],
  output: "Try again later",
};

it.each(["session", "other"] as const)(
  "pairs a real tool result with its warning in %s messages",
  async (context) => {
    const tool = {
      ...searchTool,
      output: "Partial results",
      level: "WARNING" as const,
      statusMessage: "Results truncated",
    };
    const { previewVariables, workerVariables } = await evaluateTrace([
      searchGeneration,
      tool,
    ]);
    const { transcript } = await loadTraceTranscript({
      ...traceSource,
      context,
    });
    const rows = groupTranscriptMessages(
      transcript!.threads[0]!.currentTurn.messages,
    );
    expect(rows.filter(({ type }) => type === "tool")).toEqual([
      expect.objectContaining({
        message: expect.objectContaining({
          observationId: tool.id,
          level: tool.level,
          statusMessage: tool.statusMessage,
        }),
        call: expect.objectContaining({ toolCallId: "call-1" }),
        result: expect.objectContaining({
          toolCallId: "call-1",
          output: { type: "text", value: tool.output },
        }),
      }),
    ]);
    expect(previewVariables).toStrictEqual(workerVariables);
  },
);

it("keeps the original tool warning in Sessions when evaluations use a replayed result", async () => {
  const tool = {
    ...searchTool,
    level: "WARNING" as const,
    statusMessage: "Search returned a warning",
  };
  const { previewVariables, workerVariables } = await evaluateTrace([
    searchGeneration,
    tool,
    replayedSearchGeneration,
  ]);
  const { transcript } = await loadTraceTranscript({
    ...traceSource,
    context: "session",
  });
  const rows = groupTranscriptMessages(
    transcript!.threads[0]!.currentTurn.messages,
  );
  expect(rows.filter(({ type }) => type === "tool")).toEqual([
    expect.objectContaining({
      message: expect.objectContaining({
        observationId: tool.id,
        level: tool.level,
        statusMessage: tool.statusMessage,
      }),
      result: expect.objectContaining({ isError: false }),
    }),
  ]);
  expect(previewVariables).toStrictEqual(workerVariables);
  expect(toolMessages(workerVariables)).toStrictEqual([
    searchResultMessage(
      "call-1",
      { type: "text", value: "Search timed out" },
      true,
    ),
  ]);
});

it.each([
  {
    toolOutput: null,
    expectedOutput: { type: "text", value: "Search timed out" },
    isError: true,
  },
  {
    toolOutput: {
      type: "tool-result",
      toolCallId: "call-1",
      toolName: "search",
      output: null,
      isError: false,
    },
    expectedOutput: { type: "json", value: null },
    isError: false,
  },
] as const)(
  "retains the highest-priority result when a generation replays a call: %j",
  async ({ toolOutput, expectedOutput, isError }) => {
    const { previewVariables, workerVariables } = await evaluateTrace([
      searchGeneration,
      { ...searchTool, output: toolOutput },
      replayedSearchGeneration,
    ]);
    expect(previewVariables).toStrictEqual(workerVariables);
    expect(toolMessages(workerVariables)).toStrictEqual([
      searchResultMessage("call-1", expectedOutput, isError),
    ]);
  },
);

it("matches a status-only execution and a later result to separate same-name calls", async () => {
  const firstCall = searchGeneration.output.tool_calls[0]!;
  const generation = {
    ...searchGeneration,
    output: {
      ...searchGeneration.output,
      tool_calls: [firstCall, { ...firstCall, id: "call-2" }],
    },
  };
  const { previewVariables, workerVariables } = await evaluateTrace([
    generation,
    searchTool,
    {
      ...searchTool,
      id: "tool-2",
      startTime: new Date(4),
      endTime: new Date(5),
      output: "Search succeeded",
      level: "DEFAULT",
      statusMessage: null,
    },
  ]);
  expect(previewVariables).toStrictEqual(workerVariables);
  expect(toolMessages(workerVariables)).toStrictEqual([
    searchResultMessage("call-1", { type: "json", value: null }, true),
    searchResultMessage("call-2", { type: "text", value: "Search succeeded" }),
  ]);
});

it("keeps a recovered same-name result ahead of the next execution's placeholder", async () => {
  const firstCall = searchGeneration.output.tool_calls[0]!;
  const generation = {
    ...searchGeneration,
    output: {
      ...searchGeneration.output,
      tool_calls: [firstCall, { ...firstCall, id: "call-2" }],
    },
  };
  const warning = { ...searchTool, level: "WARNING" as const };
  const replay = {
    ...replayedSearchGeneration,
    startTime: new Date(6),
    endTime: new Date(7),
    input: [
      ...generation.input,
      generation.output,
      { role: "tool", tool_call_id: "call-1", content: "RESULT A" },
    ],
  };
  const { previewVariables, workerVariables } = await evaluateTrace(
    [
      generation,
      warning,
      {
        ...warning,
        id: "tool-2",
        startTime: new Date(4),
        endTime: new Date(5),
      },
      replay,
    ],
    [
      ...threadsMapping,
      {
        templateVariable: "firstResult",
        selectedColumnId: TRACE_TRANSCRIPT_EVAL_COLUMN,
        jsonSelector: "$[0].messages[2].parts[0].output.value",
      },
    ],
  );
  expect(previewVariables).toStrictEqual(workerVariables);
  expect(workerVariables).toMatchObject({
    ok: true,
    variables: [expect.anything(), { var: "firstResult", value: "RESULT A" }],
  });
  expect(toolMessages(workerVariables)).toStrictEqual([
    {
      role: "tool",
      parts: [
        {
          type: "tool-result",
          toolCallId: "call-1",
          output: { type: "text", value: "RESULT A" },
        },
      ],
    },
    searchResultMessage("call-2", { type: "json", value: null }, false),
  ]);
});

it.each([
  { level: "DEFAULT", name: "search", statusMessage: null },
  { level: "ERROR", name: "unmatched", statusMessage: "Search unavailable" },
] as const)(
  "leaves calls without a matching result unresolved: %j",
  async (tool) => {
    const { previewVariables, workerVariables } = await evaluateTrace([
      searchGeneration,
      { ...searchTool, ...tool },
    ]);
    expect(previewVariables).toStrictEqual(workerVariables);
    expect(toolMessages(workerVariables)).toEqual([]);
  },
);

it("matches parallel same-name TOOL results by payload ID, not metadata", async () => {
  const generation = {
    id: "generation",
    traceId: "trace",
    type: "GENERATION" as const,
    name: "generation",
    parentObservationId: null,
    nestingLevel: 0,
    startTime: new Date(0),
    endTime: new Date(1),
    input: [{ role: "user", content: "Run tools" }],
    output: {
      role: "assistant",
      tool_calls: ["call-a", "call-b"].map((id) => ({
        id,
        type: "function",
        function: { name: "search", arguments: "{}" },
      })),
    },
    metadata: {},
  };
  const tools = ["call-b", "call-a"].map((id, index) => ({
    ...generation,
    id: `tool-${index}`,
    type: "TOOL" as const,
    name: "search",
    parentObservationId: generation.id,
    startTime: new Date(index + 2),
    input: {},
    output: { role: "tool", tool_call_id: id, content: `result-${id}` },
    metadata: { callID: "conflicting", toolCallId: "conflicting" },
  }));
  const observations = [generation, ...tools];
  const snapshot = structuredClone(observations);
  mocks.observations.mockResolvedValue({ observations, totalCount: 3 });

  const result = await loadTraceTranscript(trace);
  const messages = result.transcript!.threads[0]!.currentTurn.messages;
  expect(messages.filter((message) => message.role === "tool")).toHaveLength(2);
  for (const tool of tools) {
    expect(
      messages.find((message) => message.observationId === tool.id),
    ).toMatchObject({
      parts: [
        {
          type: "tool-result",
          toolCallId: tool.output.tool_call_id,
          output: { type: "text", value: tool.output.content },
        },
      ],
    });
  }
  expect(observations).toEqual(snapshot);
});

it.each(["callID", "toolCallId"])(
  "does not synthesize generation calls from metadata.%s",
  async (metadataKey) => {
    const generation = {
      id: "generation",
      traceId: "trace",
      type: "GENERATION" as const,
      name: "generation",
      parentObservationId: null,
      nestingLevel: 0,
      startTime: new Date(0),
      endTime: new Date(1),
      input: "Question",
      output: { answer: 42 },
      metadata: {},
    };
    const observations = [
      generation,
      {
        ...generation,
        id: "tool",
        type: "TOOL" as const,
        name: "search",
        parentObservationId: generation.id,
        output: { result: 42 },
        metadata: { [metadataKey]: "call-1" },
      },
    ];
    mocks.observations.mockResolvedValue({ observations, totalCount: 2 });

    const result = await loadTraceTranscript(trace);
    expect(result.transcript).toEqual(
      assembleTranscriptContext(orderObservations([generation]))?.transcript,
    );
  },
);

it.each([
  {
    structureCount: MAX_OBSERVATIONS_PER_TRACE,
    contentCount: 1000,
    cutoff: false,
  },
  {
    structureCount: MAX_OBSERVATIONS_PER_TRACE + 1,
    contentCount: 1000,
    cutoff: true,
  },
  {
    structureCount: MAX_OBSERVATIONS_PER_TRACE,
    contentCount: 1001,
    cutoff: true,
  },
])(
  "merges capped I/O with structure and reports cutoff: %j",
  async ({ structureCount, contentCount, cutoff }) => {
    const span = {
      ...searchGeneration,
      id: "span",
      type: "SPAN",
      input: null,
      output: null,
    };
    const generation = { ...span, id: "generation", type: "GENERATION" };
    const tool = { ...searchTool, output: "Excluded tool output" };
    const generationWithContent = {
      ...generation,
      input: "question",
      output: "answer",
    };
    mocks.observations
      .mockResolvedValueOnce({
        observations: [span, generation, tool],
        totalCount: structureCount,
      })
      .mockResolvedValueOnce({
        observations: [generationWithContent],
        totalCount: contentCount,
      });

    const result = await loadTraceTranscript(trace);

    expect(result.transcript?.threads[0]?.currentTurn).toMatchObject({
      observations: [{ id: generation.id, traceId: trace.traceId }],
      messages: [
        { role: "user", parts: [{ type: "text", text: "question" }] },
        { role: "assistant", parts: [{ type: "text", text: "answer" }] },
      ],
    });
    expect(result.cutoff).toBe(cutoff);
    expect(mocks.observations).toHaveBeenNthCalledWith(1, traceSource);
    expect(mocks.observations).toHaveBeenNthCalledWith(2, {
      ...traceSource,
      selectIOAndMetadata: true,
      types: ["GENERATION", "TOOL"],
      limit: 1000,
    });
  },
);

it.each([
  { parentObservationId: null, isRootObservation: true },
  { parentObservationId: "", isRootObservation: undefined },
  { parentObservationId: "external-parent", isRootObservation: true },
])(
  "falls back to normalized root input/output with root provenance: %j",
  async ({ parentObservationId, isRootObservation }) => {
    const root = {
      id: "root",
      traceId: "trace",
      parentObservationId,
      isRootObservation,
      type: "SPAN",
      name: "Root",
      startTime: new Date(0),
      endTime: new Date(1000),
      input: "Question",
      output: "Answer",
      metadata: {},
    };
    mocks.observations.mockResolvedValue({
      observations: [root],
      totalCount: 1,
    });
    mocks.root.mockResolvedValue(root);

    const result = await loadTraceTranscript({
      ...trace,
      fallbackToRootIO: true,
    });

    expect(mocks.root).toHaveBeenCalledWith({
      projectId: "project",
      traceId: "trace",
      id: "root",
      startTime: new Date(0),
      fetchWithInputOutput: true,
    });
    expect(result.cutoff).toBe(false);
    expect(result.transcript?.threads).toHaveLength(1);
    expect(result.transcript?.threads[0]?.currentTurn).toMatchObject({
      nestingLevel: 0,
      observations: [{ id: "root", traceId: "trace" }],
      messages: [
        {
          role: "user",
          source: "input",
          parts: [{ type: "text", text: "Question" }],
          observationId: "root",
          traceId: "trace",
          startTime: root.startTime,
          endTime: root.endTime,
        },
        {
          role: "assistant",
          source: "output",
          parts: [{ type: "text", text: "Answer" }],
          observationId: "root",
          traceId: "trace",
          startTime: root.startTime,
          endTime: root.endTime,
        },
      ],
    });
  },
);

it("falls back to seeded JSON chat messages with an empty-string root parent", async () => {
  const root = {
    id: "t-seed-media-image-only",
    traceId: "seed-media-image-only",
    parentObservationId: "",
    startTime: new Date(0),
    endTime: null,
    input: JSON.stringify([
      {
        role: "user",
        content: [
          { type: "text", text: "Please analyze the seeded image attachment." },
          {
            type: "image_url",
            image_url: {
              url: "@@@langfuseMedia:type=image/png|id=seed-image|source=base64_data_uri@@@",
            },
          },
        ],
      },
    ]),
    output: JSON.stringify([{ role: "assistant", content: "Image analysis" }]),
    metadata: "{}",
  };
  mocks.observations.mockResolvedValue({ observations: [root], totalCount: 1 });
  mocks.root.mockResolvedValue(root);

  const result = await loadTraceTranscript({
    ...trace,
    traceId: root.traceId,
    fallbackToRootIO: true,
  });
  expect(result.transcript?.threads[0]?.currentTurn.messages).toMatchObject([
    {
      observationId: root.id,
      role: "user",
      parts: expect.arrayContaining([
        { type: "text", text: "Please analyze the seeded image attachment." },
      ]),
    },
    {
      observationId: root.id,
      role: "assistant",
      parts: [{ type: "text", text: "Image analysis" }],
    },
  ]);
});

it("ignores session filters outside session context without fetching root I/O", async () => {
  mocks.observations.mockResolvedValue({
    observations: [searchGeneration],
    totalCount: 1,
  });
  // Exercise the runtime boundary even though typed callers cannot pass this combination.
  // @ts-expect-error Filters are only accepted in session context.
  const result = await loadTraceTranscript({
    ...filteredToolSession,
    context: "other",
    fallbackToRootIO: true,
  });
  expect(result.transcript).toEqual(
    assembleTranscriptContext(orderObservations([searchGeneration]))
      ?.transcript,
  );
  expect(mocks.observations).toHaveBeenCalledTimes(2);
  expect(mocks.root).not.toHaveBeenCalled();
});

it("leaves an empty transcript unchanged unless fallback is enabled", async () => {
  mocks.observations.mockResolvedValue({
    observations: [{ ...searchGeneration, id: "root", type: "SPAN" }],
    totalCount: 1,
  });
  expect((await loadTraceTranscript(trace)).transcript).toBeNull();
  expect(mocks.root).not.toHaveBeenCalled();
});

it("leaves the transcript empty when no root was found", async () => {
  mocks.observations.mockResolvedValue({ observations: [], totalCount: 0 });
  expect(
    (await loadTraceTranscript({ ...trace, fallbackToRootIO: true }))
      .transcript,
  ).toBeNull();
  expect(mocks.root).not.toHaveBeenCalled();
});

it("leaves the transcript empty when the root has no input/output", async () => {
  mocks.observations.mockResolvedValue({
    observations: [{ ...searchGeneration, id: "root", type: "SPAN" }],
    totalCount: 1,
  });
  mocks.root.mockResolvedValue({ input: null, output: null, metadata: {} });
  expect(
    (await loadTraceTranscript({ ...trace, fallbackToRootIO: true }))
      .transcript,
  ).toBeNull();
});

it.each([true, false])(
  "applies environment filters without transcript assembly or root fallback (matches: %s)",
  async (hasMatches) => {
    const filter = [
      {
        column: "environment",
        type: "string" as const,
        operator: "=" as const,
        value: "production",
      },
    ];
    const observation = {
      id: "production-observation",
      environment: "production",
      type: "SPAN",
      startTime: new Date(0),
      endTime: new Date(1),
      input: null,
      output: "Production response",
      metadata: {},
    };
    mocks.observations.mockResolvedValue({
      observations: hasMatches ? [observation] : [],
      totalCount: hasMatches ? 1 : 0,
    });

    const result = await loadTraceTranscript({
      ...traceSource,
      context: "session",
      filter,
      fallbackToRootIO: true,
    });

    expect(mocks.observations).toHaveBeenCalledExactlyOnceWith({
      ...traceSource,
      fallbackToRootIO: true,
      filter,
      selectIOAndMetadata: true,
      limit: 1000,
    });
    expect(mocks.root).not.toHaveBeenCalled();
    expect(result.cutoff).toBe(false);
    if (!hasMatches) {
      expect(result.transcript).toBeNull();
      return;
    }
    expect(result.transcript?.threads).toEqual([
      {
        conversationHistory: [],
        currentTurn: {
          nestingLevel: 0,
          observations: [{ id: observation.id, traceId: traceSource.traceId }],
          messages: [
            expect.objectContaining({
              observationId: observation.id,
              role: "assistant",
              parts: [{ type: "text", text: "Production response" }],
            }),
          ],
        },
      },
    ]);
  },
);

it("loads and normalizes matching span I/O without assembly or ancestors", async () => {
  const message = {
    role: "assistant" as const,
    source: "output" as const,
    parts: [{ type: "text" as const, text: "Response" }],
    observationId: "match",
    traceId: "trace",
    startTime: new Date(0),
    endTime: new Date(1),
  };
  mocks.observations.mockResolvedValue({
    observations: [
      {
        id: "match",
        type: "SPAN",
        startTime: new Date(0),
        endTime: new Date(1),
        input: null,
        output: "Response",
        metadata: {},
      },
    ],
    totalCount: 1,
  });
  const filter = [
    {
      column: "name",
      type: "string" as const,
      operator: "=" as const,
      value: "child",
    },
  ];
  const result = await loadTraceTranscript({
    ...trace,
    context: "session",
    filter,
  });
  expect(mocks.observations).toHaveBeenCalledExactlyOnceWith({
    ...traceSource,
    filter,
    selectIOAndMetadata: true,
    limit: 1000,
  });
  expect(result.transcript?.threads).toEqual([
    {
      conversationHistory: [],
      currentTurn: {
        nestingLevel: 0,
        observations: [{ id: "match", traceId: "trace" }],
        messages: [message],
      },
    },
  ]);
});

it.each([
  {
    input: [{ type: "text", text: "customer-1" }],
    output: "Order 123 is ready.",
    expectedOutput: { type: "text", value: "Order 123 is ready." },
  },
  {
    input: JSON.stringify([{ type: "text", text: "customer-1" }]),
    output: "Order 123 is ready.",
    expectedOutput: { type: "text", value: "Order 123 is ready." },
  },
  {
    input: { customerId: "customer-1" },
    output: { orders: ["Order 123 is ready."] },
    expectedOutput: {
      type: "json",
      value: { orders: ["Order 123 is ready."] },
    },
  },
  {
    input: { customerId: "customer-1" },
    output: {
      type: "tool-result",
      output: "Order 123 is ready.",
    },
    expectedOutput: { type: "text", value: "Order 123 is ready." },
  },
  ...["image/png", "application/pdf"].map((mediaType) => ({
    input: { customerId: "customer-1" },
    output: `@@@langfuseMedia:type=${mediaType}|id=tool-media|source=base64@@@`,
    expectedOutput: {
      type: "content",
      value: [expect.objectContaining({ type: "file", mediaType })],
    },
  })),
])(
  "renders tools-only observations as one paired tool row: %j",
  async ({ input, output, expectedOutput }) => {
    const tool = {
      id: "tool",
      type: "TOOL",
      name: "findUserOrders",
      startTime: new Date(0),
      endTime: new Date(1),
      input,
      output,
      metadata: {},
      level: "ERROR",
      statusMessage: "Tool failed",
    };
    const snapshot = structuredClone(tool);
    mocks.observations.mockResolvedValue({
      observations: [tool],
      totalCount: 1,
    });

    const result = await loadTraceTranscript(filteredToolSession);
    const messages = result.transcript!.threads[0]!.currentTurn.messages;
    expect(groupTranscriptMessages(messages)).toEqual([
      expect.objectContaining({
        type: "tool",
        message: expect.objectContaining({
          observationId: tool.id,
          traceId: trace.traceId,
          startTime: tool.startTime,
          endTime: tool.endTime,
          level: tool.level,
          statusMessage: tool.statusMessage,
        }),
        call: expect.objectContaining({
          toolCallId: tool.id,
          toolName: tool.name,
          input: typeof input === "string" ? JSON.parse(input) : input,
        }),
        result: expect.objectContaining({
          toolCallId: tool.id,
          toolName: tool.name,
          output: expectedOutput,
          isError: true,
        }),
      }),
    ]);
    expect(tool).toEqual(snapshot);
  },
);

it("preserves provider IDs and pairs nested tool results", async () => {
  const ids = ["call-1", "call-2"];
  const output = [
    {
      role: "assistant",
      tool_calls: ids.map((id) => ({
        id,
        type: "function",
        function: { name: "search", arguments: "{}" },
      })),
    },
    ...ids.map((id) => ({
      role: "tool",
      tool_call_id: id,
      content: `Result ${id}`,
    })),
  ];
  mocks.observations.mockResolvedValue({
    observations: [
      {
        id: "outer",
        type: "TOOL",
        name: "agent",
        input: {},
        output,
        level: "ERROR",
        startTime: new Date(0),
        endTime: new Date(1),
        metadata: {},
      },
    ],
    totalCount: 1,
  });

  const result = await loadTraceTranscript(filteredToolSession);
  const messages = result.transcript!.threads[0]!.currentTurn.messages;
  expect(groupTranscriptMessages(messages)).toEqual([
    expect.objectContaining({
      type: "tool",
      call: expect.objectContaining({
        toolCallId: "outer",
        toolName: "agent",
      }),
      result: null,
    }),
    ...ids.map((id) =>
      expect.objectContaining({
        type: "tool",
        call: expect.objectContaining({ toolCallId: id, toolName: "search" }),
        result: expect.objectContaining({
          toolCallId: id,
          output: { type: "text", value: `Result ${id}` },
        }),
      }),
    ),
  ]);
});

it.each([null, ""])(
  "preserves input for an unnamed filtered tool: %j",
  async (name) => {
    const input = { customerId: "customer-1" };
    mocks.observations.mockResolvedValue({
      observations: [
        {
          id: "tool",
          type: "TOOL",
          name,
          input,
          output: "Done",
          startTime: new Date(0),
          endTime: new Date(1),
          metadata: {},
        },
      ],
      totalCount: 1,
    });
    const result = await loadTraceTranscript(filteredToolSession);
    expect(result.transcript?.threads[0]?.currentTurn.messages).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          source: "input",
          parts: [{ type: "data", value: input }],
        }),
        expect.objectContaining({
          source: "output",
          parts: [
            expect.objectContaining({
              type: "tool-result",
              output: { type: "text", value: "Done" },
            }),
          ],
        }),
      ]),
    );
  },
);

it("does not restore unmatched root I/O when no observations match", async () => {
  mocks.observations.mockResolvedValue({ observations: [], totalCount: 0 });
  const result = await loadTraceTranscript({
    ...trace,
    fallbackToRootIO: true,
    context: "session",
    filter: [
      { column: "level", type: "string", operator: "=", value: "ERROR" },
    ],
  });
  expect(result.transcript).toBeNull();
  expect(mocks.root).not.toHaveBeenCalled();
});

it("bypasses assembly for trace-only filters and keeps each observation's full I/O in chronological order", async () => {
  const observations = [2, 1].map((index) => ({
    id: `span-${index}`,
    type: "SPAN",
    startTime: new Date(index),
    endTime: new Date(index + 1),
    input: [{ role: "user", content: "Repeated history" }],
    output: `Answer ${index}`,
    metadata: {},
  }));
  mocks.observations.mockResolvedValue({ observations, totalCount: 1001 });
  const result = await loadTraceTranscript({
    ...trace,
    fallbackToRootIO: true,
    context: "session",
    filter: [
      { column: "traceName", type: "string", operator: "=", value: "chat" },
    ],
  });
  expect(mocks.observations).toHaveBeenCalledExactlyOnceWith({
    ...traceSource,
    fallbackToRootIO: true,
    filter: [],
    selectIOAndMetadata: true,
    limit: 1000,
  });
  expect(mocks.root).not.toHaveBeenCalled();
  expect(result.cutoff).toBe(true);
  expect(
    result.transcript?.threads.map((thread) => ({
      history: thread.conversationHistory,
      id: thread.currentTurn.observations[0]?.id,
      messages: thread.currentTurn.messages.map((message) => message.parts),
    })),
  ).toEqual(
    [1, 2].map((index) => ({
      history: [],
      id: `span-${index}`,
      messages: [
        [{ type: "text", text: "Repeated history" }],
        [{ type: "text", text: `Answer ${index}` }],
      ],
    })),
  );
});
