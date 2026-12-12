import { expect, it } from "vitest";
import { z } from "zod";
import {
  fromStoredTranscriptV1,
  fromStoredExecutionIssuesV1,
  toStoredExecutionIssuesV1,
  toStoredTranscriptV1,
} from "../../eventsDispatch/serialization";
import { traceTranscriptV1Schema } from "../../eventsDispatch/versions/v1";
import { extractTranscriptEvalVariables } from "../../../features/evals/traceTranscriptEval";
import { assembleTranscriptContext } from "../../transcript/context";
import { toEvalVariables } from "../../transcript/eval-threads";
import { orderObservations } from "../../transcript/ordering";
import type {
  ExecutionIssue,
  Transcript,
  TranscriptObservation,
} from "../../transcript/types";
import {
  prepareAssembledTopicTranscript,
  renderStoredTopicText,
} from "./model-input";

const approvalCall = (id: string) => ({
  id,
  type: "function",
  function: { name: "approve", arguments: "{}" },
});

const approvalGeneration = {
  id: "generation",
  traceId: "trace",
  parentObservationId: null,
  type: "GENERATION",
  name: "generate",
  startTime: new Date(0),
  endTime: new Date(1),
  input: "Approve the operation",
  output: {
    role: "assistant",
    tool_calls: [approvalCall("call-1")],
  },
  metadata: {},
} satisfies TranscriptObservation;

const approvalTool = {
  ...approvalGeneration,
  id: "tool",
  parentObservationId: approvalGeneration.id,
  type: "TOOL",
  name: "approve",
  startTime: new Date(2),
  endTime: null,
  input: {},
  output: null,
  statusMessage: "Waiting for approval",
} satisfies TranscriptObservation;

function snapshot(observations: TranscriptObservation[]) {
  const context = assembleTranscriptContext(orderObservations(observations))!;
  return traceTranscriptV1Schema.parse(
    JSON.parse(
      JSON.stringify({
        schemaVersion: 1,
        transcript: toStoredTranscriptV1(context.transcript),
        executionIssues: toStoredExecutionIssuesV1(context.executionIssues),
        traceContext: {
          sessionId: null,
          traceTimestamp: approvalGeneration.startTime.toISOString(),
          environment: "default",
          traceName: null,
        },
      }),
    ),
  );
}

function renderSnapshot(observations: TranscriptObservation[]) {
  const stored = snapshot(observations);
  return renderStoredTopicText(
    fromStoredTranscriptV1(stored.transcript!),
    fromStoredExecutionIssuesV1(stored.executionIssues),
  );
}

const approvalResult = (toolCallId: string, output: string | null) => ({
  type: "tool-result",
  toolCallId,
  toolName: "approve",
  output,
  isError: false,
});

it("preserves pending calls and explicit JSON null results through a V1 snapshot", () => {
  const pending = snapshot([approvalGeneration, approvalTool]);
  const explicitNull = {
    ...approvalTool,
    endTime: new Date(3),
    output: approvalResult("call-1", null),
    statusMessage: null,
  };
  const completed = snapshot([approvalGeneration, explicitNull]);
  expect(
    renderStoredTopicText(fromStoredTranscriptV1(pending.transcript!), [])
      .response,
  ).toBe("pending_tool_call");
  expect(
    renderStoredTopicText(fromStoredTranscriptV1(completed.transcript!), [])
      .response,
  ).toBe("tool_result");
  expect(toEvalVariables(pending.transcript!.threads)).toStrictEqual(
    toEvalVariables(completed.transcript!.threads),
  );
});

it("keeps replayed results in their original order through V1", () => {
  const generation = {
    ...approvalGeneration,
    output: {
      ...approvalGeneration.output,
      tool_calls: [approvalCall("call-a"), approvalCall("call-b")],
    },
  };
  const replay = {
    ...generation,
    id: "replay",
    startTime: new Date(4),
    input: [
      { role: "user", content: generation.input },
      generation.output,
      {
        role: "tool",
        content: [
          approvalResult("call-b", "Result B"),
          approvalResult("call-a", "Result A"),
        ],
      },
    ],
    output: "Replay complete",
  };
  const { text } = renderSnapshot([generation, approvalTool, replay]);
  expect(text).toMatch(/Result B[\s\S]*Result A/);
});

it("places a late tool warning after the other thread's earlier reply through V1", () => {
  const replay = {
    ...approvalGeneration,
    id: "replay",
    startTime: new Date(2),
    input: [
      { role: "user", content: approvalGeneration.input },
      approvalGeneration.output,
      {
        role: "tool",
        content: [approvalResult("call-1", "Earlier tool result")],
      },
    ],
    output: "Thread A reply",
  };
  const independent = {
    ...approvalGeneration,
    id: "independent",
    startTime: new Date(3),
    input: "Unrelated request",
    output: "Thread B reply",
  };
  const warning = {
    ...approvalTool,
    parentObservationId: replay.id,
    startTime: new Date(4),
    level: "WARNING" as const,
    statusMessage: "Late approval warning",
  };
  const { text } = renderSnapshot([
    approvalGeneration,
    replay,
    independent,
    warning,
  ]);
  expect(text).toMatch(/Thread B reply[\s\S]*Late approval warning/);
});

it("keeps legacy V1 selectors on their original message after an empty tool execution", () => {
  const generation = {
    ...approvalGeneration,
    output: [
      approvalGeneration.output,
      { role: "assistant", content: "Last reply" },
    ],
  };
  const stored = snapshot([generation, approvalTool]);
  // A pre-metadata V1 reader strips unknown message fields before projection.
  const legacyMessage = z.object({
    role: z.string(),
    parts: z.array(z.unknown()),
  });
  const legacyThreads = z
    .array(
      z.object({
        conversationHistory: z.array(legacyMessage),
        currentTurn: z.object({ messages: z.array(legacyMessage) }),
      }),
    )
    .parse(stored.transcript!.threads);
  const replyMapping = {
    templateVariable: "reply",
    selectedColumnId: "threads",
    jsonSelector: "$[0].messages[2].parts[0].text",
  };
  expect(extractTranscriptEvalVariables(legacyThreads, [replyMapping])).toEqual(
    {
      ok: true,
      variables: [{ var: "reply", value: "Last reply" }],
    },
  );
  expect(toEvalVariables(stored.transcript!.threads)).toEqual([
    {
      messages: [
        ...legacyThreads[0]!.currentTurn.messages.slice(0, 2),
        {
          role: "tool",
          parts: [
            {
              ...approvalResult("call-1", null),
              output: { type: "json", value: null },
            },
          ],
        },
        legacyThreads[0]!.currentTurn.messages[2],
      ],
    },
  ]);
});

it("keeps canonical conversation evidence without provenance or opaque payloads", () => {
  const answer = "Useful answer. ".repeat(1_000);
  const transcript: Transcript = {
    threads: [
      {
        conversationHistory: [
          {
            role: "user",
            source: "input",
            parts: [{ type: "text", text: "Earlier question" }],
          },
        ],
        currentTurn: {
          nestingLevel: 0,
          observations: [
            { id: "private-observation", traceId: "private-trace" },
          ],
          messages: [
            {
              id: "private-message",
              observationId: "private-observation",
              traceId: "private-trace",
              startTime: new Date("2026-01-01T00:00:00.000Z"),
              endTime: new Date("2026-01-01T00:00:01.000Z"),
              role: "assistant",
              source: "output",
              parts: [
                { type: "text", text: answer },
                {
                  type: "reasoning",
                  content: { kind: "text", text: "private-reasoning" },
                },
                {
                  type: "file",
                  mediaType: "audio/wav",
                  content: { kind: "base64", data: "private-media" },
                  providerMetadata: { transcript: "Spoken answer" },
                },
                {
                  type: "tool-call",
                  toolCallId: "private-call",
                  toolName: "search",
                  input: { query: "Refund policy", limit: 2 },
                  providerMetadata: { toolDefinitions: "private-schema" },
                },
                {
                  type: "tool-result",
                  toolCallId: "private-call",
                  toolName: "search",
                  output: {
                    type: "json",
                    value: {
                      result: "Refunds allowed",
                      thinking: "private-thinking",
                      image: "data:image/png;base64,SElEREVO",
                    },
                  },
                },
                { type: "data", value: { count: 2 } },
              ],
            },
          ],
        },
      },
      {
        conversationHistory: [],
        currentTurn: {
          nestingLevel: 0,
          observations: [],
          messages: [
            {
              observationId: "other-observation",
              traceId: "private-trace",
              startTime: new Date("2026-01-01T00:00:02.000Z"),
              endTime: null,
              role: "user",
              source: "input",
              parts: [{ type: "text", text: "Independent question" }],
            },
          ],
        },
      },
    ],
  };
  const prepared = prepareAssembledTopicTranscript(transcript);
  expect(prepared.hasContent).toBe(true);
  const parsed = JSON.parse(prepared.text);
  expect(parsed.threads).toHaveLength(2);
  expect(parsed.threads[0].conversationHistory[0].parts[0].text).toBe(
    "Earlier question",
  );
  expect(parsed.threads[0].currentTurn[0].parts).toEqual([
    { type: "text", text: answer },
    {
      type: "file",
      mediaType: "audio/wav",
      content: "[media omitted]",
      transcript: "Spoken answer",
    },
    {
      type: "tool-call",
      toolName: "search",
      input: { query: "Refund policy", limit: 2 },
    },
    {
      type: "tool-result",
      toolName: "search",
      output: { result: "Refunds allowed", image: "[media omitted]" },
    },
    { type: "data", value: { count: 2 } },
  ]);
  expect(prepared.text).not.toMatch(/private-|SElEREVO|toolDefinitions/);
  expect(prepareAssembledTopicTranscript(null).hasContent).toBe(false);
});

it("renders a stored transcript with its execution issues as Topics text", () => {
  const at = (second: number) => new Date(`2026-01-01T00:00:0${second}.000Z`);
  const transcript: Transcript = {
    threads: [
      {
        conversationHistory: [],
        currentTurn: {
          nestingLevel: 0,
          observations: [
            { id: "generation", traceId: "trace" },
            { id: "tool", traceId: "trace" },
          ],
          messages: [
            {
              id: "user",
              observationId: "generation",
              traceId: "trace",
              startTime: at(0),
              endTime: at(1),
              role: "user",
              source: "input",
              parts: [{ type: "text", text: "Run the tests" }],
            },
            {
              id: "call",
              observationId: "generation",
              traceId: "trace",
              startTime: at(1),
              endTime: at(2),
              role: "assistant",
              source: "output",
              parts: [
                {
                  type: "tool-call",
                  toolCallId: "call-1",
                  toolName: "bash",
                  input: { command: "pytest" },
                },
              ],
            },
            {
              id: "result",
              observationId: "tool",
              traceId: "trace",
              startTime: at(2),
              endTime: at(3),
              role: "tool",
              source: "output",
              parts: [
                {
                  type: "tool-result",
                  toolCallId: "call-1",
                  toolName: "bash",
                  output: {
                    type: "text",
                    value: "def f():\n    return 1\nFAILED",
                  },
                },
              ],
            },
          ],
        },
      },
    ],
  };
  const executionIssues: ExecutionIssue[] = [
    {
      observationId: "tool",
      traceId: "trace",
      type: "TOOL",
      name: "bash",
      level: "ERROR",
      statusMessage: "exit code 1",
      startTime: at(2),
    },
  ];

  const text = renderStoredTopicText(transcript, executionIssues).text;

  expect(text).toContain("Run the tests");
  expect(text).toContain("[error TOOL bash] exit code 1");
  expect(text).toContain("def f():\n    return 1");
});

it("places an issue without a message at its moment across overlapping threads", () => {
  const at = (second: number) =>
    new Date(`2026-01-01T00:00:${String(second).padStart(2, "0")}.000Z`);
  const message = (id: string, second: number, text: string) => ({
    id,
    observationId: id,
    traceId: "trace",
    startTime: at(second),
    endTime: at(second),
    role: "assistant" as const,
    source: "output" as const,
    parts: [{ type: "text" as const, text }],
  });
  const thread = (...messages: ReturnType<typeof message>[]) => ({
    conversationHistory: [],
    currentTurn: {
      nestingLevel: 0,
      observations: messages.map(({ id }) => ({ id, traceId: "trace" })),
      messages,
    },
  });
  // The orchestrator runs on past the subagent's failed step.
  const transcript: Transcript = {
    threads: [
      thread(message("o1", 0, "Plan"), message("o2", 50, "Wrap up")),
      thread(message("s1", 20, "Search"), message("s2", 40, "Retry")),
    ],
  };

  const text = renderStoredTopicText(transcript, [
    {
      observationId: "span",
      traceId: "trace",
      type: "SPAN",
      name: "fetch",
      level: "ERROR",
      statusMessage: "timeout",
      startTime: at(30),
    },
  ]).text;

  const error = text.indexOf("[error SPAN fetch] timeout");
  expect(error).toBeGreaterThan(text.indexOf("Search"));
  expect(error).toBeLessThan(text.indexOf("Retry"));

  // The root span starts first, but its error describes the whole run.
  const withRoot = renderStoredTopicText(transcript, [
    {
      observationId: "root",
      traceId: "trace",
      type: "AGENT",
      name: "agent",
      level: "ERROR",
      statusMessage: "run failed",
      startTime: at(0),
      parentObservationId: null,
    },
  ]).text;
  // "Retry" (thread 2) renders last; the run-level error comes after every thread.
  const rootError = withRoot.indexOf("[error AGENT agent] run failed");
  expect(rootError).toBeGreaterThan(withRoot.indexOf("Retry"));
  expect(rootError).toBeGreaterThan(withRoot.lastIndexOf("</thread>"));

  // A top-level step that starts mid-run keeps its time; the root error comes after a trailing time-placed issue.
  const mixed = renderStoredTopicText(transcript, [
    {
      observationId: "root",
      traceId: "trace",
      type: "AGENT",
      name: "agent",
      level: "ERROR",
      statusMessage: "run failed",
      startTime: at(0),
      parentObservationId: null,
    },
    {
      observationId: "flat",
      traceId: "trace",
      type: "TOOL",
      name: "lookup",
      level: "ERROR",
      statusMessage: "not found",
      startTime: at(25),
      parentObservationId: null,
    },
    {
      observationId: "late",
      traceId: "trace",
      type: "SPAN",
      name: "cleanup",
      level: "ERROR",
      statusMessage: "cleanup failed",
      startTime: at(55),
      parentObservationId: "root",
    },
  ]).text;
  const flat = mixed.indexOf("[error TOOL lookup] not found");
  expect(flat).toBeGreaterThan(mixed.indexOf("Search"));
  expect(flat).toBeLessThan(mixed.indexOf("Retry"));
  expect(mixed.indexOf("[error AGENT agent] run failed")).toBeGreaterThan(
    mixed.indexOf("[error SPAN cleanup] cleanup failed"),
  );
});

it("names a structured-output response and omits the line when no assistant message exists", () => {
  const at = new Date("2026-01-01T00:00:00.000Z");
  const message = (
    id: string,
    role: "user" | "assistant",
    source: "input" | "output",
    parts: Transcript["threads"][number]["currentTurn"]["messages"][number]["parts"],
  ) => ({
    id,
    observationId: "generation",
    traceId: "trace",
    startTime: at,
    endTime: at,
    role,
    source,
    parts,
  });
  const run = (...messages: ReturnType<typeof message>[]): Transcript => ({
    threads: [
      {
        conversationHistory: [],
        currentTurn: {
          nestingLevel: 0,
          observations: [{ id: "generation", traceId: "trace" }],
          messages,
        },
      },
    ],
  });
  const request = message("u1", "user", "input", [
    { type: "text", text: "Classify this ticket" },
  ]);

  // Extraction apps answer with a JSON object only.
  const structured = renderStoredTopicText(
    run(
      request,
      message("a1", "assistant", "output", [
        { type: "data", value: { category: "billing" } },
      ] as never),
    ),
    [],
  );
  expect(structured.text).toContain(
    "last action: assistant structured output\nresponse: structured output",
  );
  expect(structured.response).toBe("structured_output");

  // A request without any assistant message: the transcript cannot tell what the run returned.
  const unanswered = renderStoredTopicText(run(request), []);
  expect(unanswered.text).toContain("last action: user message");
  expect(unanswered.text).not.toContain("response:");
  expect(unanswered.response).toBe("no_assistant_message");
});
