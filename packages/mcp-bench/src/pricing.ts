import type { TokenUsage } from "./runner/agents/types.ts";

/**
 * USD per token, used only when the agent CLI does not report a cost
 * (Codex). Values follow Langfuse's default model prices
 * (worker/src/constants/default-model-prices.json) at the time of writing.
 */
interface Price {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}

const PRICES: Record<string, Price> = {
  "gpt-6.2-sol": {
    input: 2e-6,
    output: 1e-5,
    cacheRead: 1e-7,
    cacheWrite: 2.5e-6,
  },
  "gpt-6.2-astra": {
    input: 8e-6,
    output: 4e-5,
    cacheRead: 4e-7,
    cacheWrite: 1e-5,
  },
  "gpt-6.1-sol": {
    input: 2e-6,
    output: 1e-5,
    cacheRead: 1e-7,
    cacheWrite: 2.5e-6,
  },
  "gpt-6.1-terra": {
    input: 1e-6,
    output: 5e-6,
    cacheRead: 5e-8,
    cacheWrite: 1.25e-6,
  },
  "gpt-6-sol": {
    input: 2e-6,
    output: 1e-5,
    cacheRead: 2e-7,
    cacheWrite: 2.5e-6,
  },
  "gpt-6-luna": {
    input: 1e-7,
    output: 5e-7,
    cacheRead: 1e-8,
    cacheWrite: 1.25e-7,
  },
  "gpt-5.6-sol": {
    input: 5e-6,
    output: 3e-5,
    cacheRead: 5e-7,
    cacheWrite: 6.25e-6,
  },
  "claude-sonnet-5-5": {
    input: 2e-6,
    output: 1e-5,
    cacheRead: 1e-7,
    cacheWrite: 2.5e-6,
  },
  "claude-opus-5-5": {
    input: 4e-6,
    output: 2e-5,
    cacheRead: 2e-7,
    cacheWrite: 5e-6,
  },
  "claude-haiku-5-5": {
    input: 1e-7,
    output: 5e-7,
    cacheRead: 1e-8,
    cacheWrite: 1.25e-7,
  },
};

export type CostSource = "cli" | "pricing-table" | "unknown";

function estimateCost(model: string, usage: TokenUsage): number | undefined {
  const p = PRICES[model];
  if (!p) return undefined;
  return (
    usage.input * p.input +
    usage.output * p.output +
    usage.cacheRead * p.cacheRead +
    usage.cacheWrite * p.cacheWrite
  );
}

export function resolveCost(
  model: string,
  usage: TokenUsage,
  cliCostUsd: number | undefined,
): { costUsd: number | null; costSource: CostSource } {
  if (cliCostUsd !== undefined)
    return { costUsd: cliCostUsd, costSource: "cli" };
  const est = estimateCost(model, usage);
  return est === undefined
    ? { costUsd: null, costSource: "unknown" }
    : { costUsd: est, costSource: "pricing-table" };
}
