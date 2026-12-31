import { describe, expect, it, vi } from "vitest";
import type { DecisionModelRequest } from "../../evals/decisionModelEvaluatorExecution";
import { createSecureLlmFetch } from "../secureLlmFetch";
import { LangfuseInternalTraceEnvironment, TYPESAFE_UPSTREAMS } from "../types";
import { createTypeSafeDecisionModelClient } from "./typeSafeDecisionModelClient";

vi.mock("../secureLlmFetch", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../secureLlmFetch")>();
  return {
    ...actual,
    createSecureLlmFetch: vi.fn(actual.createSecureLlmFetch),
  };
});

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const request: DecisionModelRequest = {
  state: { question: "Can I get a refund?", reply: "Yes." },
  questions: {
    readiness: {
      type: "choice",
      instructions: "Is `reply` ready to send?",
      choices: [{ value: "ready" }, { value: "needs_revision" }],
    },
    frustration: {
      type: "score",
      instructions: "How frustrated is the customer?",
      levels: [
        { description: "Calm" },
        { description: "Frustrated" },
        { description: "Angry" },
      ],
    },
    refund: {
      type: "predicate",
      instructions: "Does `question` request a refund?",
    },
  },
};

describe("createTypeSafeDecisionModelClient", () => {
  it("posts all questions in one call and maps every answer type back", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(
      jsonResponse({
        model: "jev-1.13.0",
        answers: {
          readiness: {
            type: "choice",
            choice: "ready",
            confidence: 0.82,
            probabilities: { ready: 0.91, needs_revision: 0.09 },
          },
          frustration: {
            type: "score",
            score: 1.26,
            confidence: 0.61,
            legend: { "0": "Calm", "1": "Frustrated", "2": "Angry" },
            probabilities: { "0": 0, "1": 0.74, "2": 0.26 },
          },
          refund: { type: "noul", noul: 0.97 },
        },
        usage: { input_tokens: 300, output_tokens: 9 },
      }),
    );

    const client = createTypeSafeDecisionModelClient({
      apiKey: "sk-test",
      model: "jev-latest",
      fetchImpl,
    });
    const evaluation = await client.evaluate(request);

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://api.typesafe.ai/v1/systemone");
    expect(new Headers(init.headers).get("authorization")).toBe(
      "Bearer sk-test",
    );
    // Score levels become a description list. Predicates go out as TypeSafe's noul type.
    expect(JSON.parse(init.body as string)).toEqual({
      model: "jev-latest",
      state: request.state,
      questions: {
        readiness: {
          type: "choice",
          instructions: "Is `reply` ready to send?",
          criteria: { ready: null, needs_revision: null },
        },
        frustration: {
          type: "score",
          instructions: "How frustrated is the customer?",
          criteria: ["Calm", "Frustrated", "Angry"],
        },
        refund: {
          type: "noul",
          instructions: "Does `question` request a refund?",
        },
      },
    });

    expect(evaluation).toEqual({
      model: "jev-1.13.0",
      answers: {
        readiness: {
          type: "choice",
          choice: "ready",
          probabilities: { ready: 0.91, needs_revision: 0.09 },
          confidence: 0.82,
        },
        frustration: {
          type: "score",
          score: 1.26,
          probabilities: { "0": 0, "1": 0.74, "2": 0.26 },
          confidence: 0.61,
        },
        refund: { type: "boolean", probability: 0.97 },
      },
      usage: { inputTokens: 300, outputTokens: 9 },
    });
  });

  it.each([
    ["typesafe", "https://api.typesafe.ai/v1/systemone"],
    ["vercel-ai-gateway", "https://ai-gateway.vercel.sh/typesafe/v1/systemone"],
    ["openrouter", "https://openrouter.ai/api/v1/systemone"],
    ["decision-models", "https://api.decisionmodels.io/v1/systemone"],
  ])(
    "routes the %s upstream to its TypeSafe-compatible endpoint",
    async (id, expectedUrl) => {
      const upstream = TYPESAFE_UPSTREAMS.find((u) => u.id === id)!;
      const fetchImpl = vi.fn().mockResolvedValue(
        jsonResponse({
          model: "jev",
          answers: { refund: { type: "noul", noul: 0.5 } },
        }),
      );

      const client = createTypeSafeDecisionModelClient({
        apiKey: "sk-test",
        model: "jev-latest",
        baseURL: upstream.baseURL,
        fetchImpl,
      });
      await client.evaluate({
        state: request.state,
        questions: { refund: request.questions.refund },
      });

      const [url, init] = fetchImpl.mock.calls[0] as [string, RequestInit];
      expect(url).toBe(expectedUrl);
      expect(new Headers(init.headers).get("authorization")).toBe(
        "Bearer sk-test",
      );
    },
  );

  it("posts to a custom base URL with the connection's extra headers", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(
      jsonResponse({
        model: "jev",
        answers: { refund: { type: "noul", noul: 0.5 } },
      }),
    );

    const client = createTypeSafeDecisionModelClient({
      apiKey: "sk-test",
      model: "jev-latest",
      baseURL: "https://llm-proxy.example.com/typesafe/v1/",
      extraHeaders: { "x-team": "evals" },
      fetchImpl,
    });
    await client.evaluate({
      state: request.state,
      questions: { refund: request.questions.refund },
    });

    const [url, init] = fetchImpl.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://llm-proxy.example.com/typesafe/v1/systemone");
    const headers = new Headers(init.headers);
    expect(headers.get("x-team")).toBe("evals");
    expect(headers.get("authorization")).toBe("Bearer sk-test");
  });

  it("strips the connection's extra headers on cross-origin redirects", () => {
    createTypeSafeDecisionModelClient({
      apiKey: "sk-test",
      model: "jev-latest",
      baseURL: "https://llm-proxy.example.com/typesafe/v1",
      extraHeaders: { "X-Api-Key": "proxy-secret", "x-team": "evals" },
    });

    expect(vi.mocked(createSecureLlmFetch)).toHaveBeenLastCalledWith(
      expect.objectContaining({
        additionalSensitiveHeaders: ["X-Api-Key", "x-team"],
      }),
    );
  });

  it("blocks a custom base URL that points at an internal address", async () => {
    const client = createTypeSafeDecisionModelClient({
      apiKey: "sk-test",
      model: "jev-latest",
      baseURL: "http://169.254.169.254/v1",
    });

    await expect(
      client.evaluate({
        state: request.state,
        questions: { refund: request.questions.refund },
      }),
    ).rejects.toMatchObject({ name: "LLMValidationError" });
  });

  it("tolerates the extra routing fields gateways add to the TypeSafe response", async () => {
    // OpenRouter returns its own id/provider and a cost inside usage; the model
    // is the resolved OpenRouter slug rather than the requested alias.
    const fetchImpl = vi.fn().mockResolvedValue(
      jsonResponse({
        id: "gen-dec-1789738314-X5e5eKGQdvR9rblyX250",
        model: "typesafe/jev-1.13-20260917",
        provider: "TypeSafe",
        answers: { refund: { type: "noul", noul: 0.98 } },
        usage: { input_tokens: 275, output_tokens: 20, cost: 0.00003 },
      }),
    );

    const client = createTypeSafeDecisionModelClient({
      apiKey: "sk-test",
      model: "jev-latest",
      baseURL: "https://openrouter.ai/api/v1",
      internalEnvironment: LangfuseInternalTraceEnvironment.LLMJudge,
      fetchImpl,
    });
    const evaluation = await client.evaluate({
      state: request.state,
      questions: { refund: request.questions.refund },
    });

    const [, init] = fetchImpl.mock.calls[0] as [string, RequestInit];
    expect(
      new Headers(init.headers).get("x-openrouter-trace-environment"),
    ).toBe(LangfuseInternalTraceEnvironment.LLMJudge);
    expect(JSON.parse(init.body as string).trace).toEqual({
      environment: LangfuseInternalTraceEnvironment.LLMJudge,
    });

    expect(evaluation).toEqual({
      model: "typesafe/jev-1.13-20260917",
      answers: { refund: { type: "boolean", probability: 0.98 } },
      usage: { inputTokens: 275, outputTokens: 20 },
    });
  });

  it("surfaces API failures as AI SDK call errors with the status code", async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValue(jsonResponse({ message: "invalid api key" }, 401));

    const client = createTypeSafeDecisionModelClient({
      apiKey: "sk-bad",
      model: "jev-latest",
      fetchImpl,
    });

    await expect(client.evaluate(request)).rejects.toMatchObject({
      name: "AI_APICallError",
      statusCode: 401,
      isRetryable: false,
    });
  });

  // The eval queue reschedules rate-limited jobs itself; waiting out
  // Retry-After here would hold a worker slot for up to a minute.
  it("fails fast on a rate limit instead of waiting out Retry-After", async () => {
    const fetchImpl = vi.fn().mockImplementation(
      async () =>
        new Response(JSON.stringify({ message: "Rate limit exceeded" }), {
          status: 429,
          headers: { "Content-Type": "application/json", "Retry-After": "59" },
        }),
    );

    const client = createTypeSafeDecisionModelClient({
      apiKey: "sk-test",
      model: "jev-latest",
      fetchImpl,
    });

    await expect(client.evaluate(request)).rejects.toMatchObject({
      name: "AI_APICallError",
      statusCode: 429,
      isRetryable: true,
    });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  }, 1_000);
});
