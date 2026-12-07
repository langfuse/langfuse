import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import experiment from "../experiment.ts";
import { buildSeedPayload } from "../seed/map.ts";
import { parseResultsFile } from "../seed/source.ts";
import type { Tau2Data } from "../seed/types.ts";

const raw = JSON.parse(
  readFileSync(join(import.meta.dirname, "fixture.json"), "utf8"),
) as {
  files: { name: string }[];
};
const data: Tau2Data = {
  conversations: raw.files.flatMap((f) => parseResultsFile(f.name, f)),
};

const question = (id: string) => {
  const q = experiment.questions.find((x) => x.id === id);
  if (!q) throw new Error(`no question ${id}`);
  return q;
};
const answer = (id: string) => question(id).answer(data);

// Expected values are worked out by hand from fixture.json.
describe("tau2-support answers on the hand-written fixture", () => {
  it("covers every question", () => {
    const tested = new Set([
      "lookup-tool-sequence",
      "lookup-generation-usage",
      "count-domain-model",
      "count-max-steps",
      "count-airline-tool-errors",
      "telecom-top-failing-tool",
      "cost-by-model-domain",
      "top-output-tokens-model",
      "most-tool-calls",
      "mean-reward-by-model-domain",
      "lowest-db-pass-domain",
      "inconsistent-sessions",
      "full-text-phrase",
      "expensive-failure-last-tool",
      "retail-tasks-multi-model",
      "best-model-per-domain",
    ]);
    expect(experiment.questions.map((q) => q.id).sort()).toEqual(
      [...tested].sort(),
    );
    for (const q of experiment.questions)
      expect(() => q.answerSchema.parse(q.answer(data))).not.toThrow();
  });

  it("lookup-tool-sequence names a conversation and lists only agent tool calls in order", () => {
    const prompt = question("lookup-tool-sequence").prompt(data);
    const expected = prompt.includes('"a1"')
      ? [
          "get_reservation_details",
          "update_reservation_flights",
          "get_user_details",
        ]
      : ["get_details_by_id", "send_payment_request", "send_payment_request"];
    expect(answer("lookup-tool-sequence")).toEqual({ tools: expected });
  });

  it("lookup-generation-usage counts only agent messages with usage", () => {
    expect(question("lookup-generation-usage").prompt(data)).toContain('"a1"');
    expect(answer("lookup-generation-usage")).toEqual({
      generations: 4,
      inputTokens: 1000,
      outputTokens: 100,
    });
  });

  it("filter and count questions", () => {
    expect(answer("count-domain-model")).toEqual({ count: 0 });
    expect(answer("count-max-steps")).toEqual({
      rows: [
        { domain: "airline", count: 0 },
        { domain: "retail", count: 0 },
        { domain: "telecom", count: 1 },
      ],
    });
  });

  it("tool error questions ignore the simulated user's device tools", () => {
    expect(answer("count-airline-tool-errors")).toEqual({
      failedCalls: 2,
      conversations: 2,
    });
    expect(answer("telecom-top-failing-tool")).toEqual({
      tool: "send_payment_request",
      failedCalls: 2,
      conversations: 1,
    });
  });

  it("aggregates", () => {
    const rows = (answer("cost-by-model-domain") as { rows: unknown[] }).rows;
    expect(rows).toHaveLength(4);
    expect(rows).toEqual(
      expect.arrayContaining([
        { agentModel: "model-a", domain: "airline", totalCostUsd: 0.85 },
        { agentModel: "model-b", domain: "telecom", totalCostUsd: 0.7 },
        { agentModel: "model-a", domain: "retail", totalCostUsd: 0.001 },
        { agentModel: "model-b", domain: "retail", totalCostUsd: 0.005 },
      ]),
    );
    expect(answer("top-output-tokens-model")).toEqual({
      agentModel: "model-b",
      outputTokens: 295,
    });
    expect(answer("most-tool-calls")).toEqual({
      simulationId: "a1",
      toolCalls: 3,
    });
  });

  it("score questions", () => {
    const rows = (answer("mean-reward-by-model-domain") as { rows: unknown[] })
      .rows;
    expect(rows).toEqual(
      expect.arrayContaining([
        {
          agentModel: "model-a",
          domain: "airline",
          meanReward: 0.5,
          conversations: 2,
        },
        {
          agentModel: "model-b",
          domain: "telecom",
          meanReward: 0.5,
          conversations: 2,
        },
        {
          agentModel: "model-a",
          domain: "retail",
          meanReward: 1,
          conversations: 1,
        },
        {
          agentModel: "model-b",
          domain: "retail",
          meanReward: 1,
          conversations: 1,
        },
      ]),
    );
    expect(rows).toHaveLength(4);
    expect(answer("lowest-db-pass-domain")).toEqual({
      domain: "airline",
      passRate: 0.5,
    });
    expect(answer("inconsistent-sessions")).toEqual({ count: 2 });
  });

  it("full-text-phrase names a phrase unique to the answer's conversation", () => {
    const prompt = question("full-text-phrase").prompt(data);
    const phrase = /phrase "([^"]+)"/.exec(prompt)![1]!;
    const { simulationId } = answer("full-text-phrase") as {
      simulationId: string;
    };
    const matches = data.conversations.filter((c) =>
      c.sim.messages.some((m) => m.content?.includes(phrase)),
    );
    expect(matches.map((c) => c.sim.id)).toEqual([simulationId]);
  });

  it("multi-step and cross-model questions", () => {
    expect(answer("expensive-failure-last-tool")).toEqual({
      simulationId: "a2",
      lastSuccessfulTool: null,
    });
    expect(answer("retail-tasks-multi-model")).toEqual({ count: 1 });
    expect(answer("best-model-per-domain")).toEqual({
      rows: [
        { domain: "airline", agentModel: "model-a" },
        { domain: "retail", agentModel: "model-a" },
        { domain: "telecom", agentModel: "model-b" },
      ],
    });
  });
});

describe("tau2-support seed mapping", () => {
  it("maps conversations to traces, generations, agent tool calls and scores", () => {
    const anchor = new Date("2026-01-01T00:00:00Z");
    const payload = buildSeedPayload(data.conversations, {
      tier: "tiny",
      anchor,
      log: () => {},
    });
    expect(payload.expected).toEqual({
      traces: 6,
      observations: 29,
      scores: 12,
      observationsByType: { agent: 6, generation: 14, tool: 9 },
    });
    expect(payload.window.toMs).toBe(anchor.getTime());
    const failed = payload.spans.find((s) => s.name === "cancel_reservation")!;
    expect(failed.attributes["langfuse.observation.level"]).toBe("ERROR");
    expect(payload.spans.some((s) => s.name === "toggle_airplane_mode")).toBe(
      false,
    );
    // Deterministic ids: mapping twice yields identical rows.
    const again = buildSeedPayload(data.conversations, {
      tier: "tiny",
      anchor,
      log: () => {},
    });
    expect(again.spans.map((s) => s.spanId)).toEqual(
      payload.spans.map((s) => s.spanId),
    );
  });
});
