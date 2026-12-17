import type { TopicsPipelineFixture } from "./fixture-types";

const project_id = "topics-pipeline-project";

// Chat apps that wrap the model call in spans: the root SPAN holds the chat history, the generation returns
// `{ finish_reason, message }` with the reply as a plain string, and a TOOL span echoes a tool message.
export const chatFinishReasonMessageFixture = {
  name: "Chat history on spans, generation output { finish_reason, message: string }",
  description:
    "Root SPAN input is the user/assistant history; the generation's input is system + user messages and its output an object with finish_reason and the reply text under message. A TOOL span's input is a role=tool message.",
  observations: [
    {
      project_id,
      trace_id: "finish-reason-trace",
      id: "chat-root",
      parent_observation_id: null,
      type: "SPAN",
      name: "chat",
      start_time: "2026-01-01T12:00:00.000Z",
      end_time: "2026-01-01T12:00:05.000Z",
      input: JSON.stringify([
        { role: "user", content: "What is the weather in Oslo tomorrow?" },
      ]),
      output: null,
    },
    {
      project_id,
      trace_id: "finish-reason-trace",
      id: "chat-generation",
      parent_observation_id: "chat-root",
      type: "GENERATION",
      name: "llm",
      start_time: "2026-01-01T12:00:01.000Z",
      end_time: "2026-01-01T12:00:03.000Z",
      input: JSON.stringify([
        { role: "system", content: "You are a weather assistant." },
        { role: "user", content: "What is the weather in Oslo tomorrow?" },
      ]),
      output: JSON.stringify({
        finish_reason: "stop",
        message: "Tomorrow Oslo will be cloudy with 4 degrees.",
      }),
    },
    {
      project_id,
      trace_id: "finish-reason-trace",
      id: "chat-tool",
      parent_observation_id: "chat-root",
      type: "TOOL",
      name: "forecast",
      start_time: "2026-01-01T12:00:03.500Z",
      end_time: "2026-01-01T12:00:04.000Z",
      input: JSON.stringify([
        { role: "tool", id: "call-1", content: '{"city":"Oslo"}' },
      ]),
      output: JSON.stringify({ id: "call-1", message: "cloudy, 4C" }),
    },
  ],
  topics: {
    hasContent: true,
    transcript: true,
    // Current behaviour, as in production: `{ finish_reason, message: string }` is not read as assistant text, so
    // the reply counts as structured output. The reply text still reaches the model.
    response: "structured_output",
    contains: [
      "What is the weather in Oslo tomorrow?",
      "Tomorrow Oslo will be cloudy with 4 degrees.",
    ],
  },
} satisfies TopicsPipelineFixture;

// Classification pipelines: a single root generation with an object input and a JSON object output.
export const rootGenerationStructuredOutputFixture = {
  name: "Root generation with object input and structured JSON output",
  description:
    "The trace is one GENERATION without a wrapping span; input is an object with one text field, output a JSON object with the classification.",
  observations: [
    {
      project_id,
      trace_id: "structured-trace",
      id: "classify",
      parent_observation_id: null,
      type: "GENERATION",
      name: "classify-ticket",
      start_time: "2026-01-01T12:00:00.000Z",
      end_time: "2026-01-01T12:00:01.000Z",
      input: JSON.stringify({ ticket: "My invoice shows a duplicate charge." }),
      output: JSON.stringify({ category: "billing", urgency: 2 }),
    },
  ],
  topics: {
    hasContent: true,
    transcript: true,
    response: "structured_output",
    contains: ["My invoice shows a duplicate charge.", "billing"],
  },
} satisfies TopicsPipelineFixture;

// LangGraph-style agents: the run ends on a tool call that asks the user (the app's real output), so the
// transcript ends without assistant text.
export const langGraphPendingToolCallFixture = {
  name: "LangGraph run ending on a question tool call (LangChain message types)",
  description:
    "Root AGENT input/output hold LangChain messages (type human/ai). The generation's input is system (text parts) + user + assistant messages; its output is an assistant message with empty content and a tool_call of type tool_call. The TOOL span has input but no output yet.",
  observations: [
    {
      project_id,
      trace_id: "langgraph-trace",
      id: "graph",
      parent_observation_id: null,
      type: "AGENT",
      name: "LangGraph",
      start_time: "2026-01-01T12:00:00.000Z",
      end_time: "2026-01-01T12:00:06.000Z",
      input: JSON.stringify({
        messages: [
          {
            type: "human",
            content: "Help me set up a weekly team survey.",
            id: "m1",
          },
        ],
      }),
      output: JSON.stringify({
        messages: [
          {
            type: "human",
            content: "Help me set up a weekly team survey.",
            id: "m1",
          },
          {
            type: "ai",
            content: [],
            id: "m2",
            tool_calls: [
              {
                type: "tool_call",
                id: "call-q",
                name: "ask_questions",
                args: { questions: ["Which day?"] },
              },
            ],
          },
        ],
      }),
    },
    {
      project_id,
      trace_id: "langgraph-trace",
      id: "agent-llm",
      parent_observation_id: "graph",
      type: "GENERATION",
      name: "ChatModel",
      start_time: "2026-01-01T12:00:01.000Z",
      end_time: "2026-01-01T12:00:03.000Z",
      input: JSON.stringify([
        {
          role: "system",
          content: [{ type: "text", text: "You build surveys." }],
        },
        { role: "user", content: "Help me set up a weekly team survey." },
        { role: "assistant", content: "Sure, a few questions first." },
      ]),
      output: JSON.stringify({
        role: "assistant",
        content: [],
        tool_calls: [
          {
            type: "tool_call",
            id: "call-q",
            name: "ask_questions",
            args: {
              questions: ["Which day?"],
              reasoning: "The day is missing.",
            },
          },
        ],
      }),
    },
    {
      project_id,
      trace_id: "langgraph-trace",
      id: "ask-tool",
      parent_observation_id: "graph",
      type: "TOOL",
      name: "ask_questions",
      start_time: "2026-01-01T12:00:03.500Z",
      end_time: "2026-01-01T12:00:04.000Z",
      input: JSON.stringify({ questions: ["Which day?"] }),
      output: null,
    },
  ],
  topics: {
    hasContent: true,
    transcript: true,
    response: "pending_tool_call",
    contains: [
      "Help me set up a weekly team survey.",
      "ask_questions",
      "Which day?",
    ],
  },
} satisfies TopicsPipelineFixture;

// OpenAI chat completions with function tool calls: the root generation returns only a tool call.
export const openAiFunctionToolCallFixture = {
  name: "OpenAI chat completion ending on a function tool call",
  description:
    "One root GENERATION; input is system + user + an earlier assistant tool call and its tool result; output is an assistant message with empty content and a function tool call with JSON-string arguments.",
  observations: [
    {
      project_id,
      trace_id: "openai-tools-trace",
      id: "completion",
      parent_observation_id: null,
      type: "GENERATION",
      name: "chat.completions",
      start_time: "2026-01-01T12:00:00.000Z",
      end_time: "2026-01-01T12:00:02.000Z",
      input: JSON.stringify([
        { role: "system", content: "You file support tickets." },
        { role: "user", content: "My parcel never arrived, order 991." },
        {
          role: "assistant",
          content: "",
          tool_calls: [
            {
              id: "call-1",
              type: "function",
              function: { name: "lookup_order", arguments: '{"order":991}' },
            },
          ],
        },
        {
          role: "tool",
          tool_call_id: "call-1",
          content: '{"status":"lost in transit"}',
        },
      ]),
      output: JSON.stringify({
        role: "assistant",
        content: "",
        tool_calls: [
          {
            id: "call-2",
            type: "function",
            function: {
              name: "submit_ticket",
              arguments: '{"reason":"lost parcel","order":991}',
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
    contains: [
      "My parcel never arrived, order 991.",
      "submit_ticket",
      "lost in transit",
    ],
  },
} satisfies TopicsPipelineFixture;
