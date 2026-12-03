---
name: analyze-cloud-costs
description: |
  Use when asked about Langfuse Cloud spend in Metabase cost marts: AWS versus
  ClickHouse splits, drivers by provider, service, usage type, or account, cost
  per tracing event, or cost regressions.
---

# Analyze cloud costs

Evidence-backed Langfuse Cloud cost analysis from the Metabase infra cost dashboard and its production marts, queried through the Metabase MCP (discover its tools with tool search if they are not visible). Table IDs, field IDs, a query example, the drill-down order, and caveats are in [`references/cost-marts.md`](references/cost-marts.md).

## Workflow

1. Choose the grain:
   - Headline daily totals (total, AWS, ClickHouse, tracing events, cost per 100k events): table `784`.
   - Cost structure (provider, service, usage type, operation, account, day): table `739`.
   - Driver or regression analysis: a recent complete-day window against a prior baseline.
2. Use complete UTC days; current-day AWS cost is not final.
3. Start broad, then drill down using the reference's sequence. Use `query` for quick reads, and `construct_query` plus `execute_query` to inspect or reuse a query. Keep limits explicit.
4. If a requested slice has no rows, say so rather than inferring a driver.

## Output

The time window and whether it uses complete UTC days; total cost and provider split when relevant; top drivers by service, usage type, operation, or account; a baseline comparison for "why did this change?"; the caveats; and the dashboard link or query context.
