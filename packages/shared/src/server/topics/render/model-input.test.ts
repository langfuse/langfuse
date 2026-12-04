import { expect, it } from "vitest";
import {
  fromStoredTranscriptV1,
  toStoredTranscriptV1,
} from "../../eventsDispatch/serialization";
import { traceTranscriptV1Schema } from "../../eventsDispatch/versions/v1";
import { toEvalVariables } from "../../transcript/eval-threads";
import { orderObservations } from "../../transcript/ordering";
import { assembleTranscript } from "../../transcript/transcript";
import type {
  ExecutionIssue,
  Transcript,
  TranscriptObservation,
} from "../../transcript/types";
import {
  prepareAssembledTopicTranscript,
  renderStoredTopicText,
} from "./model-input";

it("preserves pending calls and explicit JSON null results through a V1 snapshot", () => {
  const generation: TranscriptObservation = {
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
      tool_calls: [
        {
          id: "call-1",
          type: "function",
          function: { name: "approve", arguments: "{}" },
        },
      ],
    },
    metadata: {},
  };
  const tool: TranscriptObservation = {
    ...generation,
    id: "tool",
    parentObservationId: generation.id,
    type: "TOOL",
    name: "approve",
    startTime: new Date(2),
    endTime: null,
    input: {},
    output: null,
    statusMessage: "Waiting for approval",
  };
  const result = {
    type: "tool-result",
    toolCallId: "call-1",
    toolName: "approve",
    output: { type: "json", value: null },
    isError: false,
  };
  function readSnapshot(execution: TranscriptObservation) {
    const transcript = assembleTranscript(
      orderObservations([generation, execution]),
    )!;
    const stored = traceTranscriptV1Schema.parse(
      JSON.parse(
        JSON.stringify({
          schemaVersion: 1,
          transcript: toStoredTranscriptV1(transcript),
          traceContext: {
            sessionId: null,
            traceTimestamp: generation.startTime.toISOString(),
            environment: "default",
            traceName: null,
          },
        }),
      ),
    );
    return fromStoredTranscriptV1(stored.transcript!);
  }
  const pending = readSnapshot(tool);
  const completed = readSnapshot({
    ...tool,
    endTime: new Date(3),
    output: { ...result, output: null },
    statusMessage: null,
  });
  expect(renderStoredTopicText(pending, []).response).toBe("pending_tool_call");
  expect(renderStoredTopicText(completed, []).response).toBe("tool_result");
  expect(toEvalVariables(pending.threads)).toStrictEqual(
    toEvalVariables(completed.threads),
  );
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
