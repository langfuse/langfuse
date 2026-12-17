import type { TopicsPipelineFixture } from "./fixture-types";

const project_id = "topics-pipeline-project";
const trace_id = "root-only-trace";

const searchFlights = {
  type: "function",
  name: "search_flights",
  description: "Search flights between two airports.",
  parameters: {
    type: "object",
    properties: { from: { type: "string" }, to: { type: "string" } },
    required: ["from", "to"],
    additionalProperties: false,
  },
};

// Agent frameworks that log the conversation on the root agent span (OpenTelemetry GenAI `parts` messages) while
// each generation records only the tools it was offered. No generation yields a message, so no transcript
// assembles; the root's I/O is the only evidence of the run.
export const rootOnlyConversationFixture = {
  name: "Conversation only on the root agent span, generations carry tool definitions",
  description:
    "Root AGENT input is one user message and output several assistant messages, both as role/parts arrays. Child generations have input { tools } and no output, or no I/O at all; CHAIN spans are empty; TOOL spans have I/O but no generation emits tool calls.",
  observations: [
    {
      project_id,
      trace_id,
      id: "root-agent",
      parent_observation_id: null,
      type: "AGENT",
      name: "trip-agent",
      start_time: "2026-01-01T12:00:00.000Z",
      end_time: "2026-01-01T12:00:09.000Z",
      input: JSON.stringify([
        {
          role: "user",
          parts: [
            {
              type: "text",
              content: "Plan a three-day trip to Lisbon in May.",
            },
          ],
        },
      ]),
      output: JSON.stringify([
        {
          role: "assistant",
          parts: [{ type: "text", content: "Checking flights first." }],
        },
        {
          role: "assistant",
          parts: [
            {
              type: "text",
              content:
                "Here is your three-day Lisbon plan with a morning flight on May 3.",
            },
          ],
        },
      ]),
    },
    {
      project_id,
      trace_id,
      id: "chain-1",
      parent_observation_id: "root-agent",
      type: "CHAIN",
      name: "step",
      start_time: "2026-01-01T12:00:00.500Z",
      end_time: "2026-01-01T12:00:08.000Z",
      input: null,
      output: null,
    },
    {
      project_id,
      trace_id,
      id: "generation-tools",
      parent_observation_id: "chain-1",
      type: "GENERATION",
      name: "plan",
      start_time: "2026-01-01T12:00:01.000Z",
      end_time: "2026-01-01T12:00:02.000Z",
      input: JSON.stringify({ tools: [searchFlights] }),
      output: null,
    },
    {
      project_id,
      trace_id,
      id: "generation-empty",
      parent_observation_id: "chain-1",
      type: "GENERATION",
      name: "answer",
      start_time: "2026-01-01T12:00:05.000Z",
      end_time: "2026-01-01T12:00:07.000Z",
      input: null,
      output: null,
    },
    {
      project_id,
      trace_id,
      id: "tool-search",
      parent_observation_id: "chain-1",
      type: "TOOL",
      name: "search_flights",
      start_time: "2026-01-01T12:00:02.500Z",
      end_time: "2026-01-01T12:00:03.000Z",
      input: JSON.stringify({ from: "BER", to: "LIS" }),
      output: JSON.stringify({ output: "3 flights found" }),
    },
    {
      project_id,
      trace_id,
      id: "tool-shell",
      parent_observation_id: "chain-1",
      type: "TOOL",
      name: "bash",
      start_time: "2026-01-01T12:00:03.500Z",
      end_time: "2026-01-01T12:00:04.000Z",
      input: JSON.stringify({
        description: "List cached itineraries",
        command: "ls itineraries",
      }),
      output: JSON.stringify({
        exitCode: 0,
        timedOut: false,
        aborted: false,
        stdout: "may.json",
        stderr: "",
      }),
    },
  ],
  topics: {
    hasContent: true,
    transcript: false,
    response: "application_output",
    contains: [
      "[input · request] Plan a three-day trip to Lisbon in May.",
      "[output] Checking flights first.",
      "[final output] Here is your three-day Lisbon plan with a morning flight on May 3.",
    ],
    header: [
      "source: application input/output",
      "rendered user entries: 1",
      "last action: application output",
    ],
    // The offered tools are not conversation.
    excludes: ["Search flights between two airports."],
  },
} satisfies TopicsPipelineFixture;

// Same shape, but the user message is empty: the answer alone still counts.
export const rootOnlyEmptyRequestFixture = {
  name: "Conversation only on the root agent span, with an empty user message",
  description:
    "As the root-only fixture, but the root's user part is an empty string. The assistant output must still reach the model.",
  observations: [
    {
      project_id,
      trace_id: "root-only-empty-request-trace",
      id: "root-agent-empty",
      parent_observation_id: null,
      type: "AGENT",
      name: "trip-agent",
      start_time: "2026-01-01T12:00:00.000Z",
      end_time: "2026-01-01T12:00:04.000Z",
      input: JSON.stringify([
        { role: "user", parts: [{ type: "text", content: "" }] },
      ]),
      output: JSON.stringify([
        {
          role: "assistant",
          parts: [
            {
              type: "text",
              content: "Your saved itinerary is ready to share.",
            },
          ],
        },
      ]),
    },
    {
      project_id,
      trace_id: "root-only-empty-request-trace",
      id: "generation-tools-empty",
      parent_observation_id: "root-agent-empty",
      type: "GENERATION",
      name: "plan",
      start_time: "2026-01-01T12:00:01.000Z",
      end_time: "2026-01-01T12:00:02.000Z",
      input: JSON.stringify({ tools: [searchFlights] }),
      output: null,
    },
  ],
  topics: {
    hasContent: true,
    transcript: false,
    response: "application_output",
    contains: ["[final output] Your saved itinerary is ready to share."],
    // An empty request renders nothing, not its raw JSON, and is not counted.
    excludes: ["[input · request]", '"content":""'],
    header: ["rendered user entries: 0", "last action: application output"],
  },
} satisfies TopicsPipelineFixture;
