import { describe, expect, it } from "vitest";
import { topicProviderError } from "./provider-error";

function apiCall400(message: string, data?: unknown) {
  return Object.assign(new Error(message), {
    [Symbol.for("vercel.ai.error")]: true,
    [Symbol.for("vercel.ai.error.AI_APICallError")]: true,
    name: "AI_APICallError",
    statusCode: 400,
    isRetryable: false,
    ...(data !== undefined ? { data } : {}),
  });
}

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
      apiCall400("Bad request", {
        error: {
          code: "context_length_exceeded",
          message:
            "Maximum context length is 128000 tokens. Secret transcript.",
        },
      }),
    ],
    [
      "Anthropic prompt too long",
      apiCall400("prompt is too long: 215000 tokens > 200000 maximum"),
    ],
    [
      "Anthropic max_tokens context limit",
      apiCall400(
        "input length and `max_tokens` exceed context limit: 198000 + 4096 > 200000",
      ),
    ],
    [
      "Bedrock InvokeModel 400",
      Object.assign(
        new Error(
          'Bedrock InvokeModel failed with 400: {"message":"Input is too long for requested model."}',
        ),
        { status: 400 },
      ),
    ],
    [
      "Gemini token count exceeds max",
      apiCall400(
        "The input token count (1050000) exceeds the maximum number of tokens allowed (1048576).",
      ),
    ],
    [
      "gateway maximum context length of N",
      apiCall400(
        "Request token count (210000) exceeds the model's maximum context length of 200000.",
      ),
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
      expect(failure.message).not.toMatch(/Secret|215000|1050000/);
    },
  );

  it.each([
    [
      "max_tokens output limit",
      apiCall400(
        "Invalid parameter max_tokens: 8192 exceeds maximum allowed output tokens (4096).",
      ),
    ],
    [
      "field-length validation",
      apiCall400("Invalid parameter: input is too long for field user_id."),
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
