---
name: add-model-price
description: Use when editing worker/src/constants/default-model-prices.json or packages/shared/src/server/llm/types.ts, including model prices, tiers, tokenizer IDs, matchPattern regexes, price audits, or retiring selectable models.
---

# Add model price

Covers model pricing in `worker/src/constants/default-model-prices.json` and selectable models in `packages/shared/src/server/llm/types.ts`, for OpenAI, Anthropic, Bedrock, Vertex, Azure, Gemini, and TypeSafe, including scheduled audits. Open only the reference that matches the task.

## Quick start checklist

### Adding a new model

- Gather official pricing from the provider documentation.
- Generate a lowercase UUID for the model entry.
- Create a `matchPattern` that covers supported provider formats.
- Add at least one default pricing tier.
- Write every per-token price as `<USD per MTok>e-6` (`0.1e-6`, not `1e-7`).
- Map every supported semantic usage bucket to the provider aliases Langfuse
  may persist.
- Insert the pricing entry into `worker/src/constants/default-model-prices.json`.
- Update `packages/shared/src/server/llm/types.ts` if the model should be
  selectable in playground or evaluation flows.
- Validate the JSON after editing.

### Retiring a selectable model

- Confirm the shutdown or retirement on the provider's official lifecycle page.
- Remove the model from the selectable arrays in
  `packages/shared/src/server/llm/types.ts` so the model picker stops
  offering it.
- Keep its entry in `default-model-prices.json` for historical cost lookups.
- Do not reorder the arrays; if the first (default) entry retires, the next
  entry becomes the default.

### Updating an existing model

- Update the relevant prices, keys, tiers, or regexes.
- Refresh `updatedAt` to today's ISO-8601 timestamp.
- Validate the JSON after editing.

## Reference map

| Topic                           | Read this when                                                                        | File                                                                                           |
| ------------------------------- | ------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| Schema and tier rules           | You need tier condition shapes or conventions the validator does not check            | [references/schema-and-tiers.md](references/schema-and-tiers.md)                               |
| Provider sources and price keys | You need official pricing URLs, per-token conversion, or provider-specific rules      | [references/provider-sources-and-price-keys.md](references/provider-sources-and-price-keys.md) |
| Provider usage-key matrix       | You are adding or changing OpenAI, Gemini, Anthropic, or Bedrock usage keys           | [references/provider-usage-key-matrix.md](references/provider-usage-key-matrix.md)             |
| Workflow and validation         | You are applying the end-to-end edit process, editing `matchPattern`, or checking common mistakes | [references/workflow-and-validation.md](references/workflow-and-validation.md)     |
| Automated audit mode            | You are running a scheduled/default-price audit and need CI-safe edit rules           | [references/automated-audit.md](references/automated-audit.md)                                 |
| Audit memory                    | You need optional per-model context retained from a useful prior automated audit      | [references/model-audit-memory.md](references/model-audit-memory.md)                           |

## Deterministic helpers

- Pricing file validator:
  `node .agents/skills/add-model-price/scripts/validate-pricing-file.mjs`
- Match-pattern tester:
  `node .agents/skills/add-model-price/scripts/test-match-pattern.mjs --model <modelName> --accept <sample...> --reject <sample...>`
- Direct regex tester:
  `node .agents/skills/add-model-price/scripts/test-match-pattern.mjs --pattern '(?i)^(openai/)?(gpt-4o)$' --accept gpt-4o openai/gpt-4o --reject gpt-4o-mini`
