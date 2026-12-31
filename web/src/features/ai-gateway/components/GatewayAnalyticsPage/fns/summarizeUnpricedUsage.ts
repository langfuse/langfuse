export type GatewayUnpricedUsage = {
  requests: number;
  tokens: number;
  models: string[];
};

/** Summarizes model groups already filtered to observations without cost. */
export function summarizeUnpricedUsage(
  rows: Record<string, unknown>[],
): GatewayUnpricedUsage {
  const summary: GatewayUnpricedUsage = { requests: 0, tokens: 0, models: [] };
  for (const row of rows) {
    const requests = Number(row.count_count ?? 0);
    const tokens = Number(row.sum_totalTokens ?? 0);
    if (requests <= 0 || tokens <= 0) continue;
    summary.requests += requests;
    summary.tokens += tokens;
    summary.models.push(String(row.providedModelName || "Unknown model"));
  }
  return summary;
}
