import { expect, it } from "vitest";
import {
  initialTopicSetupDraft,
  topicProviderGroups,
} from "./topic-setup-flow";

const OPENAI_DEFAULTS = [
  "text-embedding-3-small",
  "text-embedding-3-large",
  "text-embedding-ada-002",
];

const connection = (
  adapter: string,
  baseURL: string | null = null,
  options: {
    provider?: string;
    customModels?: string[];
    withDefaultModels?: boolean;
  } = {},
) => ({
  id: `${adapter}-${baseURL}-${options.provider ?? ""}`,
  provider: options.provider ?? baseURL ?? adapter,
  adapter,
  customModels: options.customModels ?? [],
  withDefaultModels: options.withDefaultModels ?? true,
  baseURL,
});

const embeddingFor = (...connections: ReturnType<typeof connection>[]) =>
  Object.fromEntries(topicProviderGroups(connections, "embedding"));

it("reference: offers embedding models only where the connection can serve them", () => {
  expect(
    topicProviderGroups(
      [
        connection("anthropic"),
        connection("openai"),
        connection("openai", "https://api.openai.com/v1"),
        connection("openai", "https://eu.api.openai.com/v1"),
        connection("openai", "https://eu.api.openai.com.example.com/v1"),
        connection("openai", "https://api.deepseek.com"),
        connection("azure", "https://example.openai.azure.com"),
        connection("google-ai-studio"),
      ],
      "embedding",
    ),
  ).toEqual([
    ["openai", OPENAI_DEFAULTS],
    ["https://api.openai.com/v1", OPENAI_DEFAULTS],
    ["https://eu.api.openai.com/v1", OPENAI_DEFAULTS],
    ["google-ai-studio", ["gemini-embedding-001", "gemini-embedding-2"]],
  ]);
});

it("stress: first-party hosts without a path or on another residency region keep the defaults", () => {
  const groups = embeddingFor(
    connection("openai", "https://api.openai.com"),
    connection("openai", "https://us.api.openai.com/v1"),
  );
  expect(groups["https://api.openai.com"]).toEqual(OPENAI_DEFAULTS);
  expect(groups["https://us.api.openai.com/v1"]).toEqual(OPENAI_DEFAULTS);
});

it("stress: lookalike hosts get no OpenAI defaults", () => {
  const groups = embeddingFor(
    connection("openai", "https://api.openai.com.evil.example/v1"),
    connection("openai", "https://notapi.openai.com/v1"),
    connection("openai", "https://evil.example/api.openai.com/v1"),
  );
  expect(groups).toEqual({});
});

it("stress: an unparsable base URL gets no defaults and does not throw", () => {
  expect(() =>
    topicProviderGroups([connection("openai", "not a url")], "embedding"),
  ).not.toThrow();
  expect(embeddingFor(connection("openai", "not a url"))).toEqual({});
});

it("stress: compatible hosts and Azure keep their own custom models only", () => {
  const groups = embeddingFor(
    connection("openai", "https://api.deepseek.com", {
      customModels: ["gateway-embedder"],
    }),
    connection("azure", "https://example.openai.azure.com", {
      customModels: ["my-embedding-deployment"],
    }),
  );
  expect(groups["https://api.deepseek.com"]).toEqual(["gateway-embedder"]);
  expect(groups["https://example.openai.azure.com"]).toEqual([
    "my-embedding-deployment",
  ]);
});

it("stress: Anthropic and TypeSafe connections never appear in the embedding picker", () => {
  const groups = embeddingFor(
    connection("anthropic", null, { customModels: ["claude-embed-x"] }),
    connection("typesafe", null, { customModels: ["typesafe-model"] }),
  );
  expect(groups).toEqual({});
});

it("stress: chat pickers keep the built-in chat lists", () => {
  const chat = Object.fromEntries(
    topicProviderGroups(
      [
        connection("anthropic"),
        connection("openai", "https://api.deepseek.com"),
      ],
      "chat",
    ),
  );
  expect(chat["anthropic"]?.length ?? 0).toBeGreaterThan(0);
  expect(chat["https://api.deepseek.com"]?.length ?? 0).toBeGreaterThan(0);
});

it("stress: custom models without an embedding-like name stay pickable", () => {
  expect(
    embeddingFor(
      connection("openai", null, {
        customModels: ["house-vectors"],
        withDefaultModels: false,
      }),
    ),
  ).toEqual({ openai: ["house-vectors"] });
});

it("stress: a saved model is offered only under the connection it was saved with", () => {
  const connections = [
    connection("openai", null, { provider: "Primary" }),
    connection("openai", "https://api.deepseek.com", {
      provider: "Gateway",
      customModels: ["gateway-embedder"],
    }),
  ];
  const groups = Object.fromEntries(
    topicProviderGroups(connections, "embedding", {
      provider: "Primary",
      model: "legacy-embedder",
    }),
  );
  expect(groups["Primary"]).toContain("legacy-embedder");
  expect(groups["Gateway"]).toEqual(["gateway-embedder"]);
});

it("stress: setup preselects no embedding model a connection cannot serve", () => {
  const draft = (connections: ReturnType<typeof connection>[]) =>
    initialTopicSetupDraft({
      stored: { summary: null, embedding: null, clustering: null },
      connections,
      facets: [],
      enabledFacetIds: null,
      traceIdleMs: null,
    });
  expect(
    draft([
      connection("openai", "https://api.deepseek.com"),
      connection("anthropic"),
    ]).embedding,
  ).toBeNull();
  expect(
    draft([
      connection("openai", "https://api.deepseek.com"),
      connection("openai", "https://eu.api.openai.com/v1", {
        provider: "Primary",
      }),
    ]).embedding,
  ).toEqual({ provider: "Primary", model: "text-embedding-3-small" });
});
