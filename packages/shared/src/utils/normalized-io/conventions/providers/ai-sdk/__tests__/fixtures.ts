import type {
  NormalizedMessage,
  SpanIO,
  ToolDefinition,
} from "../../../../types";

import type { NormalizedIOFixture } from "../../__tests__/fixture-types";

// Docs-derived requests, not captured traces:
// https://ai-sdk.dev/docs/reference/ai-sdk-core/generate-text
export const documentedPromptFixtures: NormalizedIOFixture[] = [
  { name: "string prompt", input: { prompt: "Weather in San Francisco?" } },
  {
    name: "system and prompt",
    input: { system: "Answer briefly.", prompt: "Weather in San Francisco?" },
  },
  {
    name: "message prompt",
    input: { prompt: [{ role: "user", content: "Weather in San Francisco?" }] },
  },
  {
    name: "messages",
    input: {
      messages: [{ role: "user", content: "Weather in San Francisco?" }],
    },
  },
].flatMap(({ name, input }) =>
  [false, true].map((serialized): NormalizedIOFixture => ({
    name: `documented AI SDK ${name}${serialized ? " (JSON)" : ""}`,
    spanIO: {
      input: serialized ? JSON.stringify(input) : input,
      output: undefined,
      metadata: undefined,
    },
    expected: {
      messages: [
        ...(input.system
          ? [
              {
                source: "input" as const,
                role: "system" as const,
                parts: [{ type: "text" as const, text: input.system }],
              },
            ]
          : []),
        {
          source: "input",
          role: "user",
          parts: [{ type: "text", text: "Weather in San Francisco?" }],
        },
      ],
      toolDefinitions: [],
    },
  })),
);

const inputToolCallId = "call_5iGKBMczvh1pevPChrZNGSFB";
const outputToolCallId = "toolu_01XXtujJ3DBaYEZGzn96xpGt";

const toolDefinitions: ToolDefinition[] = [
  {
    type: "function",
    name: "searchLangfuseDocs",
    description:
      "Semantic search (RAG) over the Langfuse documentation. Returns a concise answer synthesized from relevant docs.",
    inputSchema: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description: "The user's question in natural language.",
        },
      },
      required: ["query"],
      additionalProperties: false,
    },
  },
  {
    type: "function",
    name: "getLangfuseDocsPage",
    description:
      "Fetch the raw Markdown for a single Langfuse docs page from a path or URL.",
    inputSchema: {
      type: "object",
      properties: {
        pathOrUrl: {
          type: "string",
          description: "A Langfuse docs path or full URL.",
        },
      },
      required: ["pathOrUrl"],
      additionalProperties: false,
    },
  },
  {
    type: "function",
    name: "getLangfuseOverview",
    description:
      "Get a high-level, machine-readable index of the Langfuse documentation.",
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
  },
];

const inputMessages = [
  {
    role: "system",
    content:
      "You are a helpful Langfuse support agent. Give correct, actionable answers with links and minimal runnable examples.",
  },
  {
    role: "user",
    content: "What can I use Langfuse for?",
  },
  {
    role: "assistant",
    content: [
      {
        type: "reasoning",
        text: "I need to find out what Langfuse is used for and review the documentation overview first.",
      },
      {
        type: "tool-call",
        toolCallId: inputToolCallId,
        toolName: "getLangfuseOverview",
        input: {},
      },
    ],
  },
  {
    role: "tool",
    content: [
      {
        type: "tool-result",
        toolCallId: inputToolCallId,
        toolName: "getLangfuseOverview",
        output: {
          type: "content",
          value: [
            {
              type: "text",
              text: "[Langfuse documentation overview response]",
            },
          ],
        },
      },
    ],
  },
];

const outputMessage = {
  role: "user",
  content: [
    {
      type: "tool_use",
      id: outputToolCallId,
      name: "extract",
      input: {
        score: "0",
        reasoning:
          "The last user message is a how-to question asking for guidance on using Langfuse evaluation features. It does not express feedback about a feature.",
      },
      caller: { type: "direct" },
    },
  ],
};

const resourceAttributes = {
  "service.name": "unknown_service:node",
  "telemetry.sdk.language": "nodejs",
  "telemetry.sdk.name": "opentelemetry",
  "telemetry.sdk.version": "2.0.1",
};

const spanMetadata = {
  attributes: {
    "gen_ai.operation.name": "chat",
    "gen_ai.provider.name": "openai.responses",
    "gen_ai.request.model": "gpt-5-2025-08-07",
    "gen_ai.tool.definitions": JSON.stringify(toolDefinitions),
  },
  resourceAttributes,
  scope: { name: "ai" },
};

/**
 * Based on the ClickHouse row for an ai.streamText.doStream observation. The
 * fixture keeps the mixed message formats from the row while reducing the
 * large system prompt and documentation response to representative values.
 */
export const vercelAiSdkMixedToolMessagesFixture = {
  name: "normalizes mixed Vercel AI SDK tool messages",
  otel: {
    scopeSpan: {
      scope: { name: "ai" },
      spans: [
        {
          traceId: Buffer.from("a6babebc8be3faed5cbf76e3afb394f1", "hex"),
          spanId: Buffer.from("9c9f649e5c57e86c", "hex"),
          parentSpanId: Buffer.from("2cd1febe538594a6", "hex"),
          name: "ai.streamText.doStream",
          kind: 3,
          attributes: [
            {
              key: "gen_ai.operation.name",
              value: { stringValue: "chat" },
            },
            {
              key: "gen_ai.provider.name",
              value: { stringValue: "openai.responses" },
            },
            {
              key: "gen_ai.request.model",
              value: { stringValue: "gpt-5-2025-08-07" },
            },
            {
              key: "gen_ai.input.messages",
              value: { stringValue: JSON.stringify(inputMessages) },
            },
            {
              key: "gen_ai.output.messages",
              value: { stringValue: JSON.stringify(outputMessage) },
            },
            {
              key: "gen_ai.tool.definitions",
              value: { stringValue: JSON.stringify(toolDefinitions) },
            },
          ],
          events: [],
          status: { code: 0 },
        },
      ],
    },
    resourceAttributes,
  },
  spanIO: {
    input: JSON.stringify({ messages: inputMessages }),
    output: JSON.stringify(outputMessage),
    metadata: spanMetadata,
  } satisfies SpanIO,
  expected: {
    messages: [
      {
        role: "system",
        parts: [
          {
            type: "text",
            text: "You are a helpful Langfuse support agent. Give correct, actionable answers with links and minimal runnable examples.",
          },
        ],
        source: "input",
      },
      {
        role: "user",
        parts: [{ type: "text", text: "What can I use Langfuse for?" }],
        source: "input",
      },
      {
        role: "assistant",
        parts: [
          {
            type: "reasoning",
            content: {
              kind: "text",
              text: "I need to find out what Langfuse is used for and review the documentation overview first.",
            },
          },
          {
            type: "tool-call",
            toolCallId: inputToolCallId,
            toolName: "getLangfuseOverview",
            input: {},
            toolType: "tool-call",
          },
        ],
        source: "input",
      },
      {
        role: "tool",
        parts: [
          {
            type: "tool-result",
            toolCallId: inputToolCallId,
            toolName: "getLangfuseOverview",
            output: {
              type: "text",
              value: "[Langfuse documentation overview response]",
            },
          },
        ],
        source: "input",
      },
      {
        role: "user",
        parts: [
          {
            type: "tool-call",
            toolCallId: outputToolCallId,
            toolName: "extract",
            input: {
              score: "0",
              reasoning:
                "The last user message is a how-to question asking for guidance on using Langfuse evaluation features. It does not express feedback about a feature.",
            },
            toolType: "tool_use",
            providerMetadata: { caller: { type: "direct" } },
          },
        ],
        source: "output",
      },
    ],
    toolDefinitions: toolDefinitions.map((definition) => ({
      name: definition.name,
      description: definition.description,
      inputSchema: definition.inputSchema,
      type: definition.type,
    })),
  },
} satisfies NormalizedIOFixture;

const previousToolCallId = "call_37WZP0DuTXwk6x43u5sz0WpD";
const outputToolCallIdFromRecovery = "call_CQBg5lwXHRCSONvKr6OT9znL";

const previousToolInput = {
  query:
    "RAG tracing Langfuse example retrieval generation evaluation datasets",
};

const outputToolInput = {
  query:
    "Langfuse Python minimal tracing example RAG retrieve span generation span OpenAI client langfuse.openai example run_experiment datasets quickstart",
};

const toolDefinition = {
  type: "function",
  name: "searchLangfuseDocs",
  inputSchema: {
    type: "object",
    properties: {
      query: {
        type: "string",
        description: "The user's question in natural language.",
      },
    },
    required: ["query"],
    additionalProperties: false,
    $schema: "http://json-schema.org/draft-07/schema#",
  },
  description: "Semantic search over the Langfuse documentation.",
};

const recoveryInputMessages = [
  {
    role: "user",
    parts: [{ type: "text", content: "Building rag" }],
  },
  {
    role: "assistant",
    parts: [
      {
        type: "text",
        content: "I'll search the Langfuse docs for a RAG example.",
      },
      {
        type: "tool_call",
        id: previousToolCallId,
        name: "searchLangfuseDocs",
        arguments: previousToolInput,
      },
    ],
  },
  {
    role: "tool",
    parts: [
      {
        type: "tool_call_response",
        id: previousToolCallId,
        response: {
          type: "content",
          value: [
            {
              type: "text",
              text: "[Reduced documentation search response]",
            },
          ],
        },
      },
    ],
  },
];

const outputMessages = [
  {
    role: "assistant",
    parts: [
      {
        type: "reasoning",
        content: "Looking into the RAG integration documentation.",
      },
      // Reasoning-generated file (AI SDK reasoning-file part, FilePart
      // nested under `file`).
      {
        type: "reasoning-file",
        file: {
          type: "file",
          data: "https://example.com/scratchpad.png",
          mediaType: "image/png",
        },
      },
      // Plain AI SDK file part (flat data | url shape).
      {
        type: "file",
        data: "UEsDBA==",
        mediaType: "application/zip",
        filename: "bundle.zip",
      },
      // Anchor-less document reference (AI SDK source part).
      {
        type: "source",
        sourceType: "url",
        id: "src_1",
        url: "https://example.com/rag-docs",
        title: "RAG integration docs",
      },
      {
        type: "tool_call",
        id: outputToolCallIdFromRecovery,
        name: "searchLangfuseDocs",
        arguments: outputToolInput,
      },
    ],
    finish_reason: "tool_call",
  },
];

const recoveryResourceAttributes = {
  "service.name": "unknown_service:node",
  "telemetry.sdk.language": "nodejs",
  "telemetry.sdk.name": "opentelemetry",
  "telemetry.sdk.version": "2.0.1",
};

const recoverySpanMetadata = {
  attributes: {
    "gen_ai.operation.name": "chat",
    "gen_ai.provider.name": "openai",
    "gen_ai.request.model": "gpt-5",
    "gen_ai.tool.definitions": JSON.stringify([toolDefinition]),
  },
  resourceAttributes: recoveryResourceAttributes,
  scope: { name: "gen_ai", attributes: {} },
};

/**
 * Captured from a production Vercel AI SDK trace:
 * trace 5f9b96b2d186c0cd172bc93272bf6f68,
 * span a661aa3c1be83d6a. Large text and tool-result payloads are reduced while
 * preserving the OTel message/tool structure that exposed the regression.
 */
export const vercelAiSdkOutputToolCallFixture = {
  name: "extracts an output tool call from GenAI message parts",
  otel: {
    scopeSpan: {
      scope: { name: "gen_ai" },
      spans: [
        {
          traceId: Buffer.from("5f9b96b2d186c0cd172bc93272bf6f68", "hex"),
          spanId: Buffer.from("a661aa3c1be83d6a", "hex"),
          parentSpanId: Buffer.from("e85de236034cf4a5", "hex"),
          name: "chat gpt-5",
          kind: 3,
          attributes: [
            {
              key: "gen_ai.operation.name",
              value: { stringValue: "chat" },
            },
            {
              key: "gen_ai.provider.name",
              value: { stringValue: "openai" },
            },
            {
              key: "gen_ai.request.model",
              value: { stringValue: "gpt-5" },
            },
            {
              key: "gen_ai.input.messages",
              value: { stringValue: JSON.stringify(recoveryInputMessages) },
            },
            {
              key: "gen_ai.tool.definitions",
              value: { stringValue: JSON.stringify([toolDefinition]) },
            },
            {
              key: "gen_ai.output.messages",
              value: { stringValue: JSON.stringify(outputMessages) },
            },
          ],
          events: [],
          status: { code: 0 },
        },
      ],
    },
    resourceAttributes: recoveryResourceAttributes,
  },
  spanIO: {
    input: JSON.stringify(recoveryInputMessages),
    output: JSON.stringify(outputMessages),
    metadata: recoverySpanMetadata,
  },
  expected: {
    messages: [
      {
        role: "user",
        parts: [{ type: "text", text: "Building rag" }],
        source: "input",
      },
      {
        role: "assistant",
        parts: [
          {
            type: "text",
            text: "I'll search the Langfuse docs for a RAG example.",
          },
          {
            type: "tool-call",
            toolCallId: previousToolCallId,
            toolName: "searchLangfuseDocs",
            input: previousToolInput,
            toolType: "tool_call",
          },
        ],
        source: "input",
      },
      {
        role: "tool",
        parts: [
          {
            type: "tool-result",
            toolCallId: previousToolCallId,
            output: {
              type: "text",
              value: "[Reduced documentation search response]",
            },
          },
        ],
        source: "input",
      },
      {
        role: "assistant",
        parts: [
          {
            type: "reasoning",
            content: {
              kind: "text",
              text: "Looking into the RAG integration documentation.",
            },
          },
          {
            type: "file",
            mediaType: "image/png",
            content: { kind: "url", url: "https://example.com/scratchpad.png" },
            // Reasoning provenance is a typed field, not a part type.
            reasoning: true,
          },
          {
            type: "file",
            mediaType: "application/zip",
            filename: "bundle.zip",
            content: { kind: "base64", data: "UEsDBA==" },
          },
          {
            // Anchor-less citations stay stream-positioned parts; anchored
            // ones live on their text part's providerMetadata.citations.
            type: "custom",
            kind: "source",
            value: {
              type: "source",
              sourceType: "url",
              id: "src_1",
              url: "https://example.com/rag-docs",
              title: "RAG integration docs",
            },
          },
          {
            type: "tool-call",
            toolCallId: outputToolCallIdFromRecovery,
            toolName: "searchLangfuseDocs",
            input: outputToolInput,
            toolType: "tool_call",
          },
        ],
        finishReason: { type: "tool-calls", raw: "tool_call" },
        source: "output",
      },
    ],
    toolDefinitions: [
      {
        name: toolDefinition.name,
        description: toolDefinition.description,
        inputSchema: toolDefinition.inputSchema,
        type: toolDefinition.type,
      },
    ],
  },
} satisfies NormalizedIOFixture;

// Verbatim stored observation IO from ChatML integration-example exports.
export const capturedTraceFixtures: NormalizedIOFixture[] = [
  // Source: worker/src/__tests__/chatml/framework-traces/vercel-aisdk-2025-11-17.trace.json; observation 1dc6768109615657
  // Host and user identifiers in metadata resourceAttributes replaced with
  // placeholders; input and output are unmodified.
  {
    name: "verbatim vercel-aisdk-2025-11-17.trace.json / 1dc6768109615657",
    spanIO: {
      input: '{"prompt":"What is the weather like today in San Francisco?"}',
      output:
        '[{"toolCallId":"call_DgKARp7a7IhJPDczfifMp6Ra","toolName":"getWeather","input":"{\\"location\\":\\"San Francisco\\"}"}]',
      metadata:
        '{"attributes":{"operation.name":"ai.generateText","ai.operationId":"ai.generateText","ai.model.provider":"openai.responses","ai.model.id":"gpt-5","ai.settings.maxRetries":"2","ai.request.headers.user-agent":"ai/5.0.76","ai.response.finishReason":"tool-calls","ai.response.providerMetadata":"{\\"openai\\":{\\"responseId\\":\\"resp_097184780dc1e1bc00691b3756e6848195a954cd789a29c378\\",\\"serviceTier\\":\\"default\\"}}","ai.usage.promptTokens":"62","ai.usage.completionTokens":"85"},"resourceAttributes":{"host.name":"dev-machine.local","host.arch":"arm64","host.id":"00000000-0000-0000-0000-000000000000","process.pid":22217,"process.executable.name":"deno","process.executable.path":"/opt/homebrew/bin/deno","process.command_args":["/opt/homebrew/bin/deno","/Users/dev/Documents/GitHub/langfuse-docs/cookbook/$deno$jupyter.mts"],"process.runtime.version":"20.11.1","process.runtime.name":"nodejs","process.runtime.description":"Node.js","process.command":"/Users/dev/Documents/GitHub/langfuse-docs/cookbook/$deno$jupyter.mts","process.owner":"dev","service.name":"unknown_service:/opt/homebrew/bin/deno","telemetry.sdk.language":"nodejs","telemetry.sdk.name":"opentelemetry","telemetry.sdk.version":"2.1.0"},"scope":{"name":"ai","attributes":{}}}',
    },
    expected: {
      messages: [
        {
          role: "user",
          parts: [
            {
              type: "text",
              text: "What is the weather like today in San Francisco?",
            },
          ],
          source: "input",
        },
        {
          role: "assistant",
          parts: [
            {
              type: "tool-call",
              toolCallId: "call_DgKARp7a7IhJPDczfifMp6Ra",
              toolName: "getWeather",
              input: {
                location: "San Francisco",
              },
            },
          ],
          source: "output",
        },
      ],
      toolDefinitions: [],
    },
  },
];

// AI SDK generateText result objects logged as observation output: the answer sits under a top-level `text`.
const userQuestion: NormalizedMessage = {
  source: "input",
  role: "user",
  parts: [{ type: "text", text: "When does order 42 ship?" }],
};
export const aiSdkResultTextFixtures: NormalizedIOFixture[] = [
  {
    name: "keeps a user-wrapped tool result distinct from an assistant's top-level text",
    spanIO: {
      input: {
        role: "user",
        text: "Order status",
        content: [
          {
            type: "tool-result",
            toolCallId: "call_1",
            toolName: "lookup_order",
            result: "Shipped",
          },
        ],
      },
      output: { role: "assistant", text: "Your order shipped." },
      metadata: undefined,
    },
    expected: {
      messages: [
        {
          source: "input",
          role: "tool",
          parts: [
            {
              type: "tool-result",
              toolCallId: "call_1",
              toolName: "lookup_order",
              output: { type: "text", value: "Shipped" },
            },
          ],
        },
        {
          source: "output",
          role: "assistant",
          parts: [{ type: "text", text: "Your order shipped." }],
        },
      ],
      toolDefinitions: [],
    },
  },
  {
    name: "uses top-level text only when the native text block is empty",
    spanIO: {
      input: { role: "assistant", content: "Hello", text: "Hello" },
      output: {
        tool_calls: [],
        content: [{ type: "text", text: "" }],
        text: "Your order shipped.",
      },
      metadata: undefined,
    },
    expected: {
      messages: [
        {
          source: "input",
          role: "assistant",
          parts: [{ type: "text", text: "Hello" }],
        },
        {
          source: "output",
          role: "assistant",
          parts: [
            { type: "text", text: "Your order shipped." },
            { type: "text", text: "" },
          ],
        },
      ],
      toolDefinitions: [],
    },
  },
  {
    name: "keeps a result object's text beside its tool calls",
    spanIO: {
      input: [{ role: "user", content: "When does order 42 ship?" }],
      output: {
        text: "Let me check the order.",
        toolCalls: [
          {
            toolCallId: "call_1",
            toolName: "lookup_order",
            args: { id: "42" },
          },
        ],
      },
      metadata: undefined,
    },
    expected: {
      messages: [
        userQuestion,
        {
          source: "output",
          role: "assistant",
          parts: [
            { type: "text", text: "Let me check the order." },
            {
              type: "tool-call",
              toolCallId: "call_1",
              toolName: "lookup_order",
              input: { id: "42" },
            },
          ],
        },
      ],
      toolDefinitions: [],
    },
  },
  {
    name: "reads a result object's text and reasoning when it has no tool calls",
    spanIO: {
      input: [{ role: "user", content: "When does order 42 ship?" }],
      output: {
        text: "Order 42 ships on Monday.",
        reasoningText: "The order record shows a Monday dispatch.",
        toolCalls: [],
      },
      metadata: undefined,
    },
    expected: {
      messages: [
        userQuestion,
        {
          source: "output",
          role: "assistant",
          parts: [
            {
              type: "reasoning",
              content: {
                kind: "text",
                text: "The order record shows a Monday dispatch.",
              },
            },
            { type: "text", text: "Order 42 ships on Monday." },
          ],
        },
      ],
      toolDefinitions: [],
    },
  },
];

// AI SDK v4 named the media type `mimeType`; v5 renamed it to `mediaType`.
export const aiSdkLegacyMimeTypeFixtures: NormalizedIOFixture[] = [
  {
    name: "keeps the media type a v4 file part declares as mimeType",
    spanIO: {
      input: {
        role: "user",
        content: [
          { type: "file", mimeType: "application/pdf", data: "JVBERi0xLjQK" },
        ],
      },
      output: {
        role: "assistant",
        content: [{ type: "text", text: "A PDF." }],
      },
      metadata: undefined,
    },
    expected: {
      messages: [
        {
          source: "input",
          role: "user",
          parts: [
            {
              type: "file",
              mediaType: "application/pdf",
              content: { kind: "base64", data: "JVBERi0xLjQK" },
            },
          ],
        },
        {
          source: "output",
          role: "assistant",
          parts: [{ type: "text", text: "A PDF." }],
        },
      ],
      toolDefinitions: [],
    },
  },
  {
    name: "keeps the media type a v4 image part declares as mimeType",
    spanIO: {
      input: {
        role: "user",
        content: [
          { type: "image", image: "iVBORw0KGgo=", mimeType: "image/png" },
        ],
      },
      output: {
        role: "assistant",
        content: [{ type: "text", text: "A PNG." }],
      },
      metadata: undefined,
    },
    expected: {
      messages: [
        {
          source: "input",
          role: "user",
          parts: [
            {
              type: "file",
              mediaType: "image/png",
              content: { kind: "base64", data: "iVBORw0KGgo=" },
            },
          ],
        },
        {
          source: "output",
          role: "assistant",
          parts: [{ type: "text", text: "A PNG." }],
        },
      ],
      toolDefinitions: [],
    },
  },
];
