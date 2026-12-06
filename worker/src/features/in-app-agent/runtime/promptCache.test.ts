import { describe, expect, it } from "vitest";

import { applyPromptCachePoints, applyPromptCacheToCall } from "./promptCache";

const bedrockCachePoint = {
  bedrock: { cachePoint: { type: "default" } },
};

const anthropicCacheControl = {
  anthropic: { cacheControl: { type: "ephemeral" } },
};

const openaiCacheBreakpoint = {
  openai: { promptCacheBreakpoint: { mode: "explicit" } },
};

const twoMessagePrompt = [
  { role: "system", content: "You are the Langfuse assistant." },
  { role: "user", content: [{ type: "text", text: "hello" }] },
];

// One completed tool turn followed by a new user turn.
const toolTurnPrompt = [
  { role: "system", content: "You are the Langfuse assistant." },
  { role: "user", content: [{ type: "text", text: "hello" }] },
  {
    role: "assistant",
    content: [{ type: "tool-call", toolCallId: "call-1" }],
  },
  {
    role: "tool",
    content: [{ type: "tool-result", toolCallId: "call-1" }],
  },
  {
    role: "assistant",
    content: [{ type: "text", text: "You have 20 prompts." }],
  },
  {
    role: "user",
    content: [{ type: "text", text: "and the versions?" }],
  },
];

const currentTimeMessage = {
  role: "user",
  content: [
    {
      type: "text",
      text: '<current_time tz="Europe/London">2026-08-24 08:53</current_time>',
    },
  ],
};

describe("applyPromptCachePoints", () => {
  it("keeps shared instructions cached across user changes and tool continuations", () => {
    for (const provider of [
      "bedrock",
      "anthropic",
      "openai-compatible",
      "openai-responses",
    ] as const) {
      const makePrompt = (name: string) => [
        ...twoMessagePrompt.slice(0, 1),
        {
          role: "system",
          content: `\n<user_context>{"user_name":"${name}"}</user_context>`,
        },
        ...twoMessagePrompt.slice(1),
      ];
      const first = applyPromptCachePoints(
        makePrompt("Demo User"),
        provider,
      ) as unknown[];
      const nextTurn = applyPromptCachePoints(
        makePrompt("Another User"),
        provider,
      ) as unknown[];
      expect(first[0]).toHaveProperty("providerOptions");
      expect(nextTurn[0]).toEqual(first[0]);
      expect(first[1]).toHaveProperty("providerOptions");
      expect(nextTurn[1]).not.toEqual(first[1]);
      const toolMessages = toolTurnPrompt.slice(2, 4);
      const continuation = applyPromptCachePoints(
        [...makePrompt("Demo User"), ...toolMessages],
        provider,
      ) as unknown[];
      expect(continuation.slice(0, 2)).toEqual(first.slice(0, 2));
      const followUp = applyPromptCachePoints(
        [...makePrompt("Demo User").slice(0, 2), ...toolTurnPrompt.slice(1)],
        provider,
      );
      const carriers = (
        followUp as Array<{
          providerOptions?: unknown;
          content?: string | Array<{ providerOptions?: unknown }>;
        }>
      ).flatMap((message, index) =>
        message.providerOptions ||
        (Array.isArray(message.content) &&
          message.content.some((part) => part.providerOptions))
          ? [index]
          : [],
      );
      expect(carriers).toEqual(
        provider === "openai-responses" ? [0, 1, 2, 6] : [0, 1, 4, 6],
      );
      if (provider === "openai-responses") {
        expect(continuation[2]).toHaveProperty("content.0.providerOptions");
      } else {
        expect(continuation[4]).toHaveProperty("providerOptions");
      }
    }
  });

  it("caches the stable system prefix and the growing conversation prefix", () => {
    // Checkpoints are tools → system → messages. Tagging the last leading
    // system message writes tools+system; tagging the last message writes
    // that plus prior turns so the next agent step can read it.
    expect(
      applyPromptCachePoints(
        [
          { role: "system", content: "You are the Langfuse assistant." },
          { role: "system", content: "Skill: error analysis." },
          { role: "user", content: [{ type: "text", text: "hello" }] },
          {
            role: "assistant",
            content: [{ type: "tool-call", toolCallId: "call-1" }],
          },
          {
            role: "tool",
            content: [{ type: "tool-result", toolCallId: "call-1" }],
          },
        ],
        "bedrock",
      ),
    ).toEqual([
      { role: "system", content: "You are the Langfuse assistant." },
      {
        role: "system",
        content: "Skill: error analysis.",
        providerOptions: bedrockCachePoint,
      },
      { role: "user", content: [{ type: "text", text: "hello" }] },
      {
        role: "assistant",
        content: [{ type: "tool-call", toolCallId: "call-1" }],
      },
      {
        role: "tool",
        content: [{ type: "tool-result", toolCallId: "call-1" }],
        providerOptions: bedrockCachePoint,
      },
    ]);
  });

  it("re-stamps the previous turn's last prefix so a follow-up user message can cache-read it", () => {
    expect(applyPromptCachePoints(toolTurnPrompt, "bedrock")).toEqual([
      {
        role: "system",
        content: "You are the Langfuse assistant.",
        providerOptions: bedrockCachePoint,
      },
      { role: "user", content: [{ type: "text", text: "hello" }] },
      {
        role: "assistant",
        content: [{ type: "tool-call", toolCallId: "call-1" }],
      },
      {
        role: "tool",
        content: [{ type: "tool-result", toolCallId: "call-1" }],
        providerOptions: bedrockCachePoint,
      },
      {
        role: "assistant",
        content: [{ type: "text", text: "You have 20 prompts." }],
      },
      {
        role: "user",
        content: [{ type: "text", text: "and the versions?" }],
        providerOptions: bedrockCachePoint,
      },
    ]);
  });

  it("keeps the previous-turn checkpoint when a trailing current-time suffix is present", () => {
    expect(
      applyPromptCachePoints(
        [...toolTurnPrompt, currentTimeMessage],
        "bedrock",
      ),
    ).toEqual([
      {
        role: "system",
        content: "You are the Langfuse assistant.",
        providerOptions: bedrockCachePoint,
      },
      { role: "user", content: [{ type: "text", text: "hello" }] },
      {
        role: "assistant",
        content: [{ type: "tool-call", toolCallId: "call-1" }],
      },
      {
        role: "tool",
        content: [{ type: "tool-result", toolCallId: "call-1" }],
        providerOptions: bedrockCachePoint,
      },
      {
        role: "assistant",
        content: [{ type: "text", text: "You have 20 prompts." }],
      },
      {
        role: "user",
        content: [{ type: "text", text: "and the versions?" }],
        providerOptions: bedrockCachePoint,
      },
      {
        role: "user",
        content: [
          {
            type: "text",
            text: '<current_time tz="Europe/London">2026-08-24 08:53</current_time>',
          },
        ],
      },
    ]);
  });

  it("walks a Responses checkpoint back from a tool result to the nearest user message", () => {
    // The Responses converter emits `prompt_cache_breakpoint` for system
    // messages, user parts, and content-typed tool outputs, not for assistant
    // messages or this agent's JSON tool results. A checkpoint chosen for one
    // of those walks back to the nearest user or system message so the next
    // in-loop step still has an explicit read point after tools+system.
    expect(
      applyPromptCachePoints(
        [
          { role: "system", content: "You are the Langfuse assistant." },
          { role: "system", content: "Skill: error analysis." },
          {
            role: "user",
            content: [
              { type: "file", data: "aGk=", mediaType: "image/png" },
              { type: "text", text: "hello" },
            ],
          },
          {
            role: "assistant",
            content: [{ type: "tool-call", toolCallId: "call-1" }],
          },
          {
            role: "tool",
            content: [{ type: "tool-result", toolCallId: "call-1" }],
          },
          currentTimeMessage,
        ],
        "openai-responses",
      ),
    ).toEqual([
      { role: "system", content: "You are the Langfuse assistant." },
      {
        role: "system",
        content: "Skill: error analysis.",
        providerOptions: openaiCacheBreakpoint,
      },
      {
        role: "user",
        content: [
          { type: "file", data: "aGk=", mediaType: "image/png" },
          {
            type: "text",
            text: "hello",
            providerOptions: openaiCacheBreakpoint,
          },
        ],
      },
      {
        role: "assistant",
        content: [{ type: "tool-call", toolCallId: "call-1" }],
      },
      {
        role: "tool",
        content: [{ type: "tool-result", toolCallId: "call-1" }],
      },
      {
        role: "user",
        content: [
          {
            type: "text",
            text: '<current_time tz="Europe/London">2026-08-24 08:53</current_time>',
          },
        ],
      },
    ]);
  });

  it("stamps the previous turn's user message and the new user turn for Responses", () => {
    expect(applyPromptCachePoints(toolTurnPrompt, "openai-responses")).toEqual([
      {
        role: "system",
        content: "You are the Langfuse assistant.",
        providerOptions: openaiCacheBreakpoint,
      },
      {
        role: "user",
        content: [
          {
            type: "text",
            text: "hello",
            providerOptions: openaiCacheBreakpoint,
          },
        ],
      },
      {
        role: "assistant",
        content: [{ type: "tool-call", toolCallId: "call-1" }],
      },
      {
        role: "tool",
        content: [{ type: "tool-result", toolCallId: "call-1" }],
      },
      {
        role: "assistant",
        content: [{ type: "text", text: "You have 20 prompts." }],
      },
      {
        role: "user",
        content: [
          {
            type: "text",
            text: "and the versions?",
            providerOptions: openaiCacheBreakpoint,
          },
        ],
      },
    ]);
  });

  it("writes a single checkpoint when the prompt is only system messages", () => {
    expect(
      applyPromptCachePoints(
        [{ role: "system", content: "You are the Langfuse assistant." }],
        "bedrock",
      ),
    ).toEqual([
      {
        role: "system",
        content: "You are the Langfuse assistant.",
        providerOptions: bedrockCachePoint,
      },
    ]);
  });

  it("keeps existing provider options and does not replace an existing cache stamp", () => {
    expect(
      applyPromptCachePoints(
        [
          {
            role: "system",
            content: "You are the Langfuse assistant.",
            providerOptions: { bedrock: { somethingElse: true } },
          },
          {
            role: "user",
            content: [{ type: "text", text: "hello" }],
            providerOptions: {
              bedrock: { cachePoint: { type: "default", ttl: "1h" } },
            },
          },
        ],
        "bedrock",
      ),
    ).toEqual([
      {
        role: "system",
        content: "You are the Langfuse assistant.",
        providerOptions: {
          bedrock: { somethingElse: true, cachePoint: { type: "default" } },
        },
      },
      {
        role: "user",
        content: [{ type: "text", text: "hello" }],
        providerOptions: {
          bedrock: { cachePoint: { type: "default", ttl: "1h" } },
        },
      },
    ]);

    expect(
      applyPromptCachePoints(
        [
          {
            role: "system",
            content: "You are the Langfuse assistant.",
            providerOptions: { anthropic: { somethingElse: true } },
          },
          {
            role: "user",
            content: [{ type: "text", text: "hello" }],
            providerOptions: {
              anthropic: { cacheControl: { type: "ephemeral", ttl: "1h" } },
            },
          },
        ],
        "anthropic",
      ),
    ).toEqual([
      {
        role: "system",
        content: "You are the Langfuse assistant.",
        providerOptions: {
          anthropic: {
            somethingElse: true,
            cacheControl: { type: "ephemeral" },
          },
        },
      },
      {
        role: "user",
        content: [{ type: "text", text: "hello" }],
        providerOptions: {
          anthropic: { cacheControl: { type: "ephemeral", ttl: "1h" } },
        },
      },
    ]);
  });
});

describe("applyPromptCacheToCall", () => {
  it("stamps Anthropic cacheControl for native Claude Messages", () => {
    const options = {
      prompt: twoMessagePrompt,
      maxOutputTokens: 1024,
    };

    expect(
      applyPromptCacheToCall({
        provider: "anthropic.messages",
        modelId: "claude-opus-4-8",
        options,
      }),
    ).toEqual({
      maxOutputTokens: 1024,
      prompt: [
        {
          role: "system",
          content: "You are the Langfuse assistant.",
          providerOptions: anthropicCacheControl,
        },
        {
          role: "user",
          content: [{ type: "text", text: "hello" }],
          providerOptions: anthropicCacheControl,
        },
      ],
    });
  });

  it("stamps Responses prompt_cache_breakpoint for Claude ids and leaves GPT ids unchanged", () => {
    const options = {
      prompt: twoMessagePrompt,
      maxOutputTokens: 1024,
    };

    expect(
      applyPromptCacheToCall({
        provider: "openai.responses",
        modelId: "gpt-5.6-sol",
        options,
      }),
    ).toBe(options);
    expect(
      applyPromptCacheToCall({
        provider: "openai.responses",
        modelId: "claude-opus-5",
        options,
      }),
    ).toEqual({
      maxOutputTokens: 1024,
      prompt: [
        {
          role: "system",
          content: "You are the Langfuse assistant.",
          providerOptions: openaiCacheBreakpoint,
        },
        {
          role: "user",
          content: [
            {
              type: "text",
              text: "hello",
              providerOptions: openaiCacheBreakpoint,
            },
          ],
        },
      ],
    });
  });

  it("stamps Bedrock cache points for an application inference profile ARN with a Claude capability hint", () => {
    // The ARN is opaque, so detection runs against the operator-provided
    // capability model id while the ARN stays the invoked model.
    const options = {
      prompt: twoMessagePrompt,
      maxOutputTokens: 1024,
    };

    expect(
      applyPromptCacheToCall({
        provider: "amazon-bedrock",
        modelId:
          "arn:aws:bedrock:us-east-1:111122223333:application-inference-profile/1a2b3c4d",
        capabilityModelId: "us.anthropic.claude-opus-5",
        options,
      }),
    ).toEqual({
      maxOutputTokens: 1024,
      prompt: [
        {
          role: "system",
          content: "You are the Langfuse assistant.",
          providerOptions: bedrockCachePoint,
        },
        {
          role: "user",
          content: [{ type: "text", text: "hello" }],
          providerOptions: bedrockCachePoint,
        },
      ],
    });
  });

  it("keeps an application inference profile ARN non-Claude when no hint is set", () => {
    const options = {
      prompt: twoMessagePrompt,
      maxOutputTokens: 1024,
    };

    expect(
      applyPromptCacheToCall({
        provider: "amazon-bedrock",
        modelId:
          "arn:aws:bedrock:us-east-1:111122223333:application-inference-profile/1a2b3c4d",
        options,
      }),
    ).toBe(options);
  });

  it("keeps an ARN non-Claude when the capability hint names a non-Claude model", () => {
    // cachePoint and Anthropic thinking fields are rejected by non-Claude
    // models, so the hint must decide Claude-ness, not the ARN.
    const options = {
      prompt: twoMessagePrompt,
      maxOutputTokens: 1024,
    };

    expect(
      applyPromptCacheToCall({
        provider: "amazon-bedrock",
        modelId:
          "arn:aws:bedrock:us-east-1:111122223333:application-inference-profile/1a2b3c4d",
        capabilityModelId: "meta.llama3-70b-instruct-v1:0",
        options,
      }),
    ).toBe(options);
  });

  it("ignores the capability hint for non-Bedrock providers", () => {
    const options = {
      prompt: twoMessagePrompt,
      maxOutputTokens: 1024,
    };

    expect(
      applyPromptCacheToCall({
        provider: "openai.responses",
        modelId: "gpt-5.6-sol",
        capabilityModelId: "us.anthropic.claude-opus-5",
        options,
      }),
    ).toBe(options);
  });

  it("stamps Bedrock cache points for Claude models and leaves other models unchanged", () => {
    const options = {
      prompt: twoMessagePrompt,
      maxOutputTokens: 1024,
    };

    expect(
      applyPromptCacheToCall({
        provider: "amazon-bedrock",
        modelId: "meta.llama3-70b-instruct-v1:0",
        options,
      }),
    ).toBe(options);
    expect(
      applyPromptCacheToCall({
        provider: "amazon-bedrock",
        modelId: "eu.anthropic.claude-opus-4-8",
        options,
      }),
    ).toEqual({
      maxOutputTokens: 1024,
      prompt: [
        {
          role: "system",
          content: "You are the Langfuse assistant.",
          providerOptions: bedrockCachePoint,
        },
        {
          role: "user",
          content: [{ type: "text", text: "hello" }],
          providerOptions: bedrockCachePoint,
        },
      ],
    });
  });
});
