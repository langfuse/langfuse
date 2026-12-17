import type { TopicsPipelineFixture } from "./fixture-types";

const project_id = "topics-pipeline-project";

const searchFlights = {
  type: "function",
  name: "search_flights",
  description: "Search flights between two airports.",
  parameters: { type: "object", properties: { from: { type: "string" } } },
};

// Root-only conversation where a tool fails. The failure and the request are reported like in a transcript run.
export const rootOnlyWithToolErrorFixture = {
  name: "Conversation only on the root agent span, with a failed tool",
  description:
    "Root AGENT carries the user request and the answer as role/parts messages; the generation has only tool definitions; one TOOL span ends with level ERROR.",
  observations: [
    {
      project_id,
      trace_id: "root-only-error-trace",
      id: "root-agent-error",
      parent_observation_id: null,
      type: "AGENT",
      name: "trip-agent",
      start_time: "2026-01-01T12:00:00.000Z",
      end_time: "2026-01-01T12:00:06.000Z",
      input: JSON.stringify([
        {
          role: "user",
          parts: [
            { type: "text", content: "Find me a hotel in Porto for Friday." },
          ],
        },
      ]),
      output: JSON.stringify([
        {
          role: "assistant",
          parts: [
            {
              type: "text",
              content: "The booking service is down, please try again later.",
            },
          ],
        },
      ]),
    },
    {
      project_id,
      trace_id: "root-only-error-trace",
      id: "generation-tools-error",
      parent_observation_id: "root-agent-error",
      type: "GENERATION",
      name: "plan",
      start_time: "2026-01-01T12:00:01.000Z",
      end_time: "2026-01-01T12:00:02.000Z",
      input: JSON.stringify({ tools: [searchFlights] }),
      output: null,
    },
    {
      project_id,
      trace_id: "root-only-error-trace",
      id: "tool-hotels",
      parent_observation_id: "root-agent-error",
      type: "TOOL",
      name: "search_hotels",
      level: "ERROR",
      status_message: "upstream timeout",
      start_time: "2026-01-01T12:00:03.000Z",
      end_time: "2026-01-01T12:00:04.000Z",
      input: JSON.stringify({ city: "Porto" }),
      output: null,
    },
  ],
  topics: {
    hasContent: true,
    transcript: false,
    response: "application_output",
    contains: [
      "[input · request] Find me a hotel in Porto for Friday.",
      "[error TOOL search_hotels] upstream timeout",
      "[final output] The booking service is down",
    ],
    // The header describes what is rendered: the root I/O is the run.
    header: [
      "source: application input/output",
      "rendered user entries: 1",
      "error signals: 1",
      "last action: application output",
      "response: application output",
    ],
  },
} satisfies TopicsPipelineFixture;

// Root I/O that repeats the transcript: the request is the generation's user message, the root output the
// generation's reply. A transcript exists, so root I/O is not stored and the text equals main's.
export const rootRepeatsTranscriptFixture = {
  name: "Root agent I/O repeats the generation's messages",
  description:
    "Root AGENT input is the same user message the generation receives; root output is the generation's reply. Common when both the root and the generations carry I/O.",
  observations: [
    {
      project_id,
      trace_id: "root-repeats-trace",
      id: "root-repeats",
      parent_observation_id: null,
      type: "AGENT",
      name: "support-agent",
      start_time: "2026-01-01T12:00:00.000Z",
      end_time: "2026-01-01T12:00:03.000Z",
      input: JSON.stringify([
        {
          role: "user",
          parts: [
            { type: "text", content: "Which plan includes priority support?" },
          ],
        },
      ]),
      output: JSON.stringify([
        {
          role: "assistant",
          parts: [
            {
              type: "text",
              content: "The Business plan includes priority support.",
            },
          ],
        },
      ]),
    },
    {
      project_id,
      trace_id: "root-repeats-trace",
      id: "generation-repeats",
      parent_observation_id: "root-repeats",
      type: "GENERATION",
      name: "llm",
      start_time: "2026-01-01T12:00:01.000Z",
      end_time: "2026-01-01T12:00:02.000Z",
      input: JSON.stringify([
        { role: "user", content: "Which plan includes priority support?" },
      ]),
      output: JSON.stringify({
        role: "assistant",
        content: "The Business plan includes priority support.",
      }),
    },
  ],
  topics: {
    hasContent: true,
    transcript: true,
    response: "assistant_text",
    contains: [
      "Which plan includes priority support?",
      "The Business plan includes priority support.",
    ],
    // Each appears once: nothing from the root is added.
    excludes: ["[input · request]", "[final output]"],
    header: ["rendered user entries: 1", "last action: assistant text"],
  },
  openQuestion:
    "If root I/O were stored next to every transcript, the renderer would drop the repeated input and mark the reply '· final output' (no duplicate text), at the cost of larger envelopes. Store always, store only the parts that differ, or keep 'only without a transcript'?",
} satisfies TopicsPipelineFixture;

// The transcript ends on a tool call (the app turns its result into the answer); the root output holds the
// answer the user got. Today the answer is not shown to the model.
export const pendingToolCallWithRootAnswerFixture = {
  name: "Transcript ends on a tool call, root output holds the answer",
  description:
    "Root SPAN output is the app's answer; the generation's last output is a tool call whose result the app renders. In this shape the root output usually differs from the transcript's ending.",
  observations: [
    {
      project_id,
      trace_id: "pending-root-answer-trace",
      id: "root-app",
      parent_observation_id: null,
      type: "SPAN",
      name: "handle-message",
      start_time: "2026-01-01T12:00:00.000Z",
      end_time: "2026-01-01T12:00:04.000Z",
      input: JSON.stringify({ message: "Book a table for four tonight." }),
      output: JSON.stringify({
        reply: "Your table for four is booked for 19:30.",
      }),
    },
    {
      project_id,
      trace_id: "pending-root-answer-trace",
      id: "generation-book",
      parent_observation_id: "root-app",
      type: "GENERATION",
      name: "llm",
      start_time: "2026-01-01T12:00:01.000Z",
      end_time: "2026-01-01T12:00:02.000Z",
      input: JSON.stringify([
        { role: "system", content: "You book restaurant tables." },
        { role: "user", content: "Book a table for four tonight." },
      ]),
      output: JSON.stringify({
        role: "assistant",
        content: "",
        tool_calls: [
          {
            id: "call-book",
            type: "function",
            function: {
              name: "book_table",
              arguments: '{"people":4,"time":"19:30"}',
            },
          },
        ],
      }),
    },
  ],
  topics: {
    hasContent: true,
    transcript: true,
    response: "pending_tool_call",
    contains: ["Book a table for four tonight.", "book_table"],
    // Current behaviour: the answer the user got never reaches the model.
    excludes: ["Your table for four is booked for 19:30."],
  },
  openQuestion:
    "Render the root output when it differs from the transcript's ending? The text would gain '[final output] Your table for four is booked for 19:30.' and the response would read application_output for traces of this shape.",
} satisfies TopicsPipelineFixture;
