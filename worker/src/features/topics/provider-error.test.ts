import { describe, expect, it } from "vitest";
import { topicProviderError } from "./provider-error";

describe("topicProviderError", () => {
  it("classifies a 429 the AI SDK gave up retrying as a rate limit", () => {
    // Shape of the AI SDK's RetryError: the provider error sits in lastError, with no cause.
    const providerError = Object.assign(new Error("Too many requests"), {
      name: "AI_APICallError",
      statusCode: 429,
    });
    const retryError = Object.assign(
      new Error("Failed after 3 attempts. Last error: Too many requests"),
      {
        name: "AI_RetryError",
        errors: [providerError],
        lastError: providerError,
      },
    );

    const failure = topicProviderError(retryError, {
      slot: "summary",
      provider: "Bedrock",
      model: "us.anthropic.claude-haiku-5-5",
    });

    expect(failure.reason).toBe("rate_limit");
    expect(failure.details.httpStatus).toBe(429);
  });

  it.each([
    [
      "OpenAI code",
      Object.assign(new Error("Bad request"), {
        [Symbol.for("vercel.ai.error")]: true,
        [Symbol.for("vercel.ai.error.AI_APICallError")]: true,
        name: "AI_APICallError",
        statusCode: 400,
        isRetryable: false,
        data: {
          error: {
            code: "context_length_exceeded",
            message:
              "This model's maximum context length is 128000 tokens. Secret transcript.",
          },
        },
      }),
    ],
    [
      "OpenAI Responses API message",
      Object.assign(
        new Error(
          "Your input exceeds the context window of this model. Please adjust your input and try again.",
        ),
        {
          [Symbol.for("vercel.ai.error")]: true,
          [Symbol.for("vercel.ai.error.AI_APICallError")]: true,
          name: "AI_APICallError",
          statusCode: 400,
          isRetryable: false,
        },
      ),
    ],
    [
      "Anthropic prompt too long",
      Object.assign(
        new Error("prompt is too long: 215000 tokens > 200000 maximum"),
        {
          [Symbol.for("vercel.ai.error")]: true,
          [Symbol.for("vercel.ai.error.AI_APICallError")]: true,
          name: "AI_APICallError",
          statusCode: 400,
          isRetryable: false,
          data: {
            type: "error",
            error: {
              type: "invalid_request_error",
              message: "prompt is too long: 215000 tokens > 200000 maximum",
            },
          },
        },
      ),
    ],
    [
      "Bedrock InvokeModel plain 400",
      Object.assign(
        new Error(
          'Bedrock InvokeModel failed with 400: {"message":"Input is too long for requested model."}',
        ),
        { status: 400 },
      ),
    ],
    [
      "Gemini / Vertex token count exceeds max",
      Object.assign(
        new Error(
          "The input token count (1050000) exceeds the maximum number of tokens allowed (1048576).",
        ),
        {
          [Symbol.for("vercel.ai.error")]: true,
          [Symbol.for("vercel.ai.error.AI_APICallError")]: true,
          name: "AI_APICallError",
          statusCode: 400,
          isRetryable: false,
        },
      ),
    ],
    [
      "Anthropic backticked max_tokens context limit",
      Object.assign(
        new Error(
          "input length and `max_tokens` exceed context limit: 198000 + 4096 > 200000",
        ),
        {
          [Symbol.for("vercel.ai.error")]: true,
          [Symbol.for("vercel.ai.error.AI_APICallError")]: true,
          name: "AI_APICallError",
          statusCode: 400,
          isRetryable: false,
        },
      ),
    ],
    [
      "OpenAI-compatible gateway maximum context length of N",
      Object.assign(
        new Error(
          "Request token count (210000) exceeds the model's maximum context length of 200000.",
        ),
        {
          [Symbol.for("vercel.ai.error")]: true,
          [Symbol.for("vercel.ai.error.AI_APICallError")]: true,
          name: "AI_APICallError",
          statusCode: 400,
          isRetryable: false,
        },
      ),
    ],
    [
      "OpenRouter maximum context length",
      Object.assign(new Error("Bad Request"), {
        [Symbol.for("vercel.ai.error")]: true,
        [Symbol.for("vercel.ai.error.AI_APICallError")]: true,
        name: "AI_APICallError",
        statusCode: 400,
        isRetryable: false,
        responseBody: JSON.stringify({
          error: {
            code: 400,
            message:
              "This endpoint's maximum context length is 200000 tokens. However, you requested about 250000 tokens.",
          },
        }),
      }),
    ],
  ])(
    "classifies %s as context_length_exceeded without pausing or leaking provider text",
    (_label, error) => {
      const failure = topicProviderError(error, {
        slot: "summary",
        provider: "Anthropic",
        model: "claude-haiku-5-5",
      });

      expect(failure.reason).toBe("context_length_exceeded");
      expect(failure.blockReason).toBeNull();
      expect(failure.details.httpStatus).toBe(400);
      expect(failure.message).toMatch(/context window/i);
      expect(failure.message).not.toMatch(/Secret|215000|1050000|250000/);
    },
  );

  it.each([
    [
      "max_tokens output limit error",
      Object.assign(
        new Error(
          "Invalid parameter max_tokens: 8192 exceeds maximum allowed output tokens (4096).",
        ),
        {
          [Symbol.for("vercel.ai.error")]: true,
          [Symbol.for("vercel.ai.error.AI_APICallError")]: true,
          name: "AI_APICallError",
          statusCode: 400,
          isRetryable: false,
        },
      ),
    ],
    [
      "parameter length validation mentioning input is too long",
      Object.assign(
        new Error("Invalid parameter: input is too long for field user_id."),
        {
          [Symbol.for("vercel.ai.error")]: true,
          [Symbol.for("vercel.ai.error.AI_APICallError")]: true,
          name: "AI_APICallError",
          statusCode: 400,
          isRetryable: false,
        },
      ),
    ],
    [
      "unrelated 400 echoing context-length phrases in non-message responseBody fields",
      Object.assign(new Error("Invalid schema"), {
        [Symbol.for("vercel.ai.error")]: true,
        [Symbol.for("vercel.ai.error.AI_APICallError")]: true,
        name: "AI_APICallError",
        statusCode: 400,
        isRetryable: false,
        responseBody: JSON.stringify({
          error: {
            message: "Invalid schema",
            param:
              "Input is too long for requested model. This model's maximum context length is 128000 tokens.",
          },
        }),
      }),
    ],
  ])("keeps %s as invalid_input", (_label, error) => {
    const failure = topicProviderError(error, {
      slot: "summary",
      provider: "OpenAI",
      model: "gpt-6-luna",
    });

    expect(failure.reason).toBe("invalid_input");
    expect(failure.details.httpStatus).toBe(400);
  });
});
