# Schema and tiers

The entry and tier shapes are defined by the Zod schemas in `worker/src/scripts/upsertDefaultModelPrices.ts` (`DefaultModelPriceSchema`, `PricingTierSchema`) and `packages/shared/src/features/model-pricing/validation.ts` (tier conditions). `validate-pricing-file.mjs` enforces the structural invariants. Copy a mature sibling entry (see `provider-usage-key-matrix.md`) rather than writing an entry from scratch.

## Conventions nothing checks

- The default tier ID is `{model-id}_tier_default`, named `Standard`, with `isDefault: true`, `priority: 0`, and `conditions: []`.
- `tokenizerId` is usually `"claude"`, `"openai"`, or `null`; `tokenizerConfig` is usually `null`.

## Tier conditions

Conditional tiers have `isDefault: false`, a unique `priority > 0`, and at least one condition. Two condition shapes exist.

Usage threshold (operators `gt`, `gte`, `lt`, `lte`, `eq`, `neq`), for example a large-context tier:

```json
{
  "usageDetailPattern": "(input|prompt|cached)",
  "operator": "gt",
  "value": 200000,
  "caseSensitive": false
}
```

Observation attribute (`source` is `model_parameters` or `metadata`; operator `in` only), for example a service tier:

```json
{
  "source": "model_parameters",
  "key": "service_tier",
  "operator": "in",
  "values": ["fast", "priority"]
}
```
