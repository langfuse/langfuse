# Langfuse Cloud cost marts

Dashboard: https://langfuse.metabaseapp.com/dashboard/22-infra-cost?account=&date=past90days&tab=20-tab-1

## Tables

| Purpose | Table | ID |
| --- | --- | --- |
| Unified AWS and ClickHouse cost rows by provider, service, usage type, account, and day | `langfuse_prod.mart_daily_cost_chart` | `739` |
| Daily headline totals plus tracing event counts and cost per 100k events | `langfuse_prod.mart_daily_cost_with_events` | `784` |
| Detailed AWS CUR summary by product, operation, account, and usage type | `langfuse_prod.mart_aws_cost_daily_by_service` | `610` |
| Detailed ClickHouse costs by entity and metric | `langfuse_prod.mart_clickhouse_daily_cost` | `689` |

Prefer `739` for structural breakdowns and `784` for daily headline totals.

## Field IDs

`mart_daily_cost_chart` (`739`):

| Field ID | Field |
| --- | --- |
| `t739-0` | `usage_date` |
| `t739-1` | `service_provider` |
| `t739-2` | `service_name` |
| `t739-3` | `operation` |
| `t739-4` | `usage_type` |
| `t739-5` | `account_name` |
| `t739-6` | `cost_usd` |

`mart_daily_cost_with_events` (`784`):

| Field ID | Field |
| --- | --- |
| `t784-0` | `usage_date` |
| `t784-1` | `total_cost_usd` |
| `t784-2` | `clickhouse_cost_usd` |
| `t784-3` | `aws_cost_usd` |
| `t784-5` | `s3_api_operations_cost_usd` |
| `t784-6` | `total_tracing_events` |
| `t784-7` | `total_cost_per_100k_events` |

## Query shape

Pass `filters`, `aggregations`, `group_by`, and `fields` as JSON arrays; if a tool schema insists on strings, serialize the same arrays as JSON strings. Provider and service split since a date:

```json
{
  "table_id": 739,
  "filters": [
    {
      "field_id": "t739-0",
      "operation": "greater-than-or-equal",
      "value": "2026-05-09"
    }
  ],
  "aggregations": [{ "function": "sum", "field_id": "t739-6" }],
  "group_by": [{ "field_id": "t739-1" }, { "field_id": "t739-2" }],
  "limit": "200"
}
```

Other breakdowns aggregate `sum(t739-6)` and group by `t739-1` plus the dimension (`t739-4` usage type, `t739-5` account, `t739-0` for a daily trend).

## Drill-down for a cost spike

1. Compare total daily cost in `784`.
2. Split the same days by provider in `739`.
3. Split the dominant provider by service.
4. Split the dominant service by usage type, operation, and account.

## Caveats

- Current-day AWS cost can be incomplete because AWS CUR data lands late; prefer the last complete UTC days.
- ClickHouse rows in the unified mart are labeled `cost_usd`, but the source metric is ClickHouse credits. Mention this when precision or billing interpretation matters.
- Field IDs can change when Metabase models are rebuilt. If a query fails, search Metabase for the table name and inspect its metadata before changing the analysis.
