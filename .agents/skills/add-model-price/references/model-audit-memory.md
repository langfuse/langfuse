# Model Price Audit Memory

This file is an optional snapshot of the latest automated audit whose
per-model results add useful context for a future run. It is orientation only;
reconfirm every price and tier against official provider sources before making
a change or reporting a row as confirmed.

The audit agent may replace the snapshot below with its complete current
`modelsChecked` table, and only in a run that also changes
`default-model-prices.json` or `packages/shared/src/server/llm/types.ts`.
Keep only one snapshot, never append run history or narrative, never persist a
partial set of checked models, and do not update this file only to refresh the
audit date. Durable facts belong in `provider-sources-and-price-keys.md`.

## Latest useful snapshot

Audit date: 2026-12-06. Scope: full OpenAI gpt-5/gpt-6 family (including
`gpt-5-pro` and `o3-pro`, not currently selectable), full Anthropic Claude
lineup, the priced Gemini 3.x/4.x lineup plus `gemini-2.5-flash-lite`, and
TypeSafe Jev re-confirmed against official pricing and deprecations pages. One
real fix: `gpt-6-cyber`'s own model page now publishes a Large Context
cache-write rate ($50/MTok for the 30m default, $100/MTok for 12h) that the
prior entry did not have, and had been priced at the plain Large Context input
rate ($40/MTok) as a fallback. The published rate is 1.25x the Large Context
input rate, the same relationship Standard pricing already used ($25/MTok on
$20/MTok input), so the Large Context cache-write family
(`input_cache_creation`/`cache_write_tokens`/`input_cache_write_tokens`) was
corrected from `40e-6` to `50e-6`. `gpt-5.6-cyber`'s cache-write prices were
re-derived from its "1.25x the uncached input rate" footnote and already
matched both tiers exactly; no change needed there.

The OpenAI Dec 11, 2026 "GPT-5 and o3" shutdown batch also lists `gpt-5-pro`,
`gpt-5-pro-2025-10-06`, `o3-pro`, and `o3-pro-2025-06-10` alongside the models
already tracked in `provider-sources-and-price-keys.md`; all four already have
pricing entries but are not in `openAIModels`, so the eventual shutdown needs
no selectable-array change for them. Claude Mythos Preview
(`claude-mythos-preview`) is now officially "Deprecated" (since 2026-06-09,
retirement "to be announced") on the model-deprecations page; it has no
published price row and is not in `anthropicModels`, so this is informational
only. AI Studio's model-lifecycle page now explicitly lists `gemini-2.0-flash`
and `gemini-2.0-flash-lite` as "Shut down," but neither ID is in
`vertexAIModels` or `googleAIStudioModels`, so no array change was needed.
`gemini-4-argon`'s scheduled 2026-12-15 shutdown and `claude-opus-4-5-20251101`'s
2027-01-22 retirement are both reconfirmed still pending (not yet due).
`gemini-2.5-pro`/`gemini-2.5-flash` remain only "Deprecated" (not "Shut
down"), still unresolved pending a human default pick. AWS Bedrock numeric
pricing still could not be re-confirmed (known blocker); Azure OpenAI has no
Azure-specific pricing entries to check (Azure deployments match the bare
OpenAI `matchPattern`s).

| Provider  | Model                        | Change  | Comments                                                                      |
| --------- | ----------------------------- | ------- | ------------------------------------------------------------------------------ |
| Anthropic | claude-opus-4-8               | none    | Confirmed unchanged: $5/$25, cache read $0.50; no Fast mode tier (Fast mode section lists only Fable 5.2, Mythos 5.2, Opus 5.5, Opus 5 preview). |
| Anthropic | claude-fable-5-2              | none    | Confirmed unchanged: $8/$40, cache read $0.20 (0.025x), 5m $10, 1h $16.       |
| Anthropic | claude-mythos-5-2             | none    | Confirmed unchanged: same rates as Fable 5.2; Fast mode $16/$80.              |
| Anthropic | claude-fable-5-1              | none    | Confirmed unchanged: $10/$50, cache read $0.25 (0.025x), 5m $12.50, 1h $20.   |
| Anthropic | claude-mythos-5-1             | none    | Confirmed unchanged: same rates as Fable 5.1.                                |
| Anthropic | claude-fable-5                | none    | Confirmed unchanged: $10/$50, cache read $1 (standard 0.1x), 5m $12.50, 1h $20. |
| Anthropic | claude-mythos-5               | none    | Confirmed unchanged: same rates as Fable 5.                                  |
| Anthropic | claude-opus-5-5               | none    | Confirmed unchanged: $4/$20, cache read $0.20 (0.05x); Fast mode $8/$40.      |
| Anthropic | claude-opus-5                 | none    | Confirmed unchanged: $5/$25, cache read $0.50; Fast mode $10/$50 (research preview). |
| Anthropic | claude-opus-4-7               | none    | Confirmed unchanged: $5/$25, cache read $0.50; no Fast mode tier.              |
| Anthropic | claude-opus-4-6               | none    | Confirmed unchanged: $5/$25, cache read $0.50; no Fast mode tier.              |
| Anthropic | claude-opus-4-5-20251101      | none    | Confirmed unchanged: $5/$25, cache read $0.50; still Deprecated, retires 2027-01-22 (not yet due). |
| Anthropic | claude-sonnet-5-5             | none    | Confirmed unchanged: $2/$10, cache read $0.10 (0.05x).                        |
| Anthropic | claude-sonnet-5               | none    | Confirmed unchanged: $2/$10 standard (cancelled Sep 2026 increase).           |
| Anthropic | claude-sonnet-4-6             | none    | Confirmed unchanged: $3/$15, cache read $0.30.                                |
| Anthropic | claude-sonnet-4-5-20250929    | none    | Retired on Anthropic-operated platforms (2026-11-30), deprecated-only on Bedrock bedrock-runtime. Already absent from `anthropicModels`; pricing entry kept for historical traces. |
| Anthropic | claude-haiku-5-5              | none    | Confirmed unchanged: <=100K $0.10/$0.50; >100K $0.50/$2.50 (5x tier).         |
| Anthropic | claude-haiku-4-5-20251001     | none    | Confirmed unchanged: $1/$5, cache read $0.10. Still only a "not sooner than Oct 15, 2026" floor, no dated retirement. |
| Google    | gemini-4-argon                | none    | Confirmed already stepped up to Carbon's rates: Standard $4/$20/$0.20, Priority $7.20/$36/$0.36. Still deprecated, shuts down 2026-12-15 routing to gemini-4-carbon (not yet due). |
| Google    | gemini-4-carbon                | none    | Confirmed unchanged: Standard $4/$20/$0.20, Priority $7.20/$36/$0.36.         |
| Google    | gemini-4-neon                 | none    | Confirmed unchanged: Standard $3/$15/$0.15, Priority $5.40/$27/$0.27.         |
| Google    | gemini-4-hydrogen             | none    | Confirmed unchanged: Standard $1.50/$7.50/$0.075, Priority $2.70/$13.50/$0.135. |
| Google    | gemini-3.8-flash              | none    | Confirmed unchanged: $0.75/$3.75/$0.075; still due to step up to $1.50/$7.50/$0.15 on 2027-01-01. |
| Google    | gemini-3.7-flash              | none    | Confirmed unchanged: same rates/schedule as gemini-3.8-flash (pricing page omitted this row this run; parity confirmed via the deprecations page auto-route note). |
| Google    | gemini-3.6-flash              | none    | Confirmed unchanged: same rates/schedule as gemini-3.8-flash.                |
| Google    | gemini-3.5-flash-lite         | none    | Confirmed unchanged: $0.30/$2.50/$0.03, Priority $0.54/$4.50/$0.05; no announced step. |
| Google    | gemini-3.1-pro-preview        | none    | Confirmed unchanged: Standard $2/$12/$0.20 (<=200k), Priority $3.60/$21.60/$0.36. |
| Google    | gemini-3.1-flash-lite         | none    | Confirmed unchanged: $0.25/$1.50/$0.025, Priority $0.45/$2.70/$0.045; shutdown still 2027-05-07. |
| Google    | gemini-3-flash-preview        | none    | Confirmed unchanged: $0.50/$3/$0.05 (text), Priority $0.90/$5.40/$0.09.       |
| Google    | gemini-2.5-flash-lite         | none    | Confirmed unchanged: $0.10/$0.40/$0.01, Priority $0.18/$0.72/$0.018. Selectable in both `vertexAIModels` and `googleAIStudioModels`; Active with no retirement date. |
| Google    | gemini-2.5-pro                | none    | Still "Deprecated" (not "Shut down"), auto-routes to gemini-3.8-flash, no pricing-page row. Unresolved: second entry in `googleAIStudioModels`, needs human default pick alongside gemini-2.5-flash. |
| Google    | gemini-2.5-flash              | none    | Still "Deprecated" (not "Shut down"), auto-routes to gemini-3.5-flash-lite, no pricing-page row. Unresolved: first (default) entry in `googleAIStudioModels`, needs human default pick. |
| OpenAI    | gpt-6.2-astra                 | none    | Confirmed unchanged: short $8/$0.40/$40, Large Context 2x/2x/1.5x; Ultrafast 3x promo through 2027-02-28 then 6x; no Flex tier. |
| OpenAI    | gpt-6.2-sol                   | none    | Confirmed unchanged: short $2/$0.10/$10, Large Context 2x/2x/1.5x.            |
| OpenAI    | gpt-6-astra                   | none    | Confirmed unchanged: $10/$1(cache)/$50, Large Context 2x/2x/1.5x; Ultrafast/Fast/Flex tiers unchanged. |
| OpenAI    | gpt-6-cyber                   | updated | Large Context cache-write (`input_cache_creation`/`cache_write_tokens`/`input_cache_write_tokens`) corrected from `40e-6` (input-rate fallback) to `50e-6`: the model's own page now publishes $50/MTok (30m) / $100/MTok (12h) for Large Context cache writes, 1.25x the $40/MTok Large Context input rate, matching Standard's own 1.25x relationship ($25/MTok on $20/MTok). Standard tier and Large Context input/output/cache-read unchanged ($20/$2/$100 Standard; $40/$4/$150 Large Context). |
| OpenAI    | gpt-6-sol                     | none    | Confirmed unchanged: $2/$0.20/$10.                                            |
| OpenAI    | gpt-6.1-sol                   | none    | Confirmed unchanged: $2/$0.10/$10; Ultrafast $12/$0.60/$60.                   |
| OpenAI    | gpt-6.1-terra                 | none    | Confirmed unchanged: $1/$0.05/$5.                                             |
| OpenAI    | gpt-6-luna                    | none    | Confirmed unchanged: $0.10/$0.01/$0.50.                                       |
| OpenAI    | gpt-5.6-sol                   | none    | Confirmed already updated to post-promo price $5/$0.50/$30 (promo lapsed 2026-11-21); no published Ultrafast price. |
| OpenAI    | gpt-5.6-terra                 | none    | Confirmed unchanged: $2/$0.20/$12.                                            |
| OpenAI    | gpt-5.6-luna                  | none    | Confirmed unchanged: $0.20/$0.02/$1.20.                                       |
| OpenAI    | gpt-5.6-cyber                 | none    | Confirmed unchanged: Standard $12.50/$1.25/$75; Large Context $25/$2.50/$112.50. Both tiers' cache-write prices re-derived from the page's "1.25x uncached input rate" footnote and match exactly. |
| OpenAI    | gpt-5.5-2026-04-23            | none    | Confirmed unchanged: $5/$0.50/$30.                                            |
| OpenAI    | gpt-5.5-pro-2026-04-23        | none    | Confirmed unchanged: $30/no cache/$180.                                       |
| OpenAI    | gpt-5.4                       | none    | Confirmed unchanged: $2.50/$0.25/$15.                                         |
| OpenAI    | gpt-5.4-pro                   | none    | Confirmed unchanged: $30/no cache/$180.                                       |
| OpenAI    | gpt-5.4-mini                  | none    | Confirmed unchanged: $0.75/$0.075/$4.50.                                      |
| OpenAI    | gpt-5.4-nano                  | none    | Confirmed unchanged: $0.20/$0.02/$1.25.                                       |
| OpenAI    | gpt-5.3-codex                 | none    | Confirmed unchanged: $1.75/$0.175/$14.                                        |
| OpenAI    | gpt-5.2                       | none    | Confirmed unchanged: $1.75/$0.175/$14.                                        |
| OpenAI    | gpt-5.1                       | none    | Confirmed unchanged: $1.25/$0.125/$10.                                        |
| OpenAI    | gpt-5                         | none    | Confirmed unchanged: $1.25/$0.125/$10.                                        |
| OpenAI    | gpt-5-mini                    | none    | Confirmed unchanged: $0.25/$0.025/$2.                                         |
| OpenAI    | gpt-5-nano                    | none    | Confirmed unchanged: $0.05/$0.005/$0.40.                                      |
| OpenAI    | gpt-5-pro                     | none    | Confirmed unchanged: $15/no cache/$120. Not in `openAIModels`; shuts down 2026-12-11 per the deprecations page alongside gpt-5/o3 (not yet due). |
| OpenAI    | o3                            | none    | Confirmed unchanged: $2/$0.50/$8.                                             |
| OpenAI    | o3-pro                        | none    | Confirmed unchanged: $20/no cache/$80. Not in `openAIModels`; shuts down 2026-12-11 alongside gpt-5/o3 (not yet due). |
| OpenAI    | gpt-4.1                       | none    | Confirmed unchanged: $2/$0.50/$8.                                             |
| OpenAI    | gpt-4.1-mini                  | none    | Confirmed unchanged: $0.40/$0.10/$1.60.                                       |
| OpenAI    | gpt-4o                        | none    | Confirmed unchanged: $2.50/$1.25/$10.                                         |
| OpenAI    | gpt-4o-mini                   | none    | Confirmed unchanged: $0.15/$0.075/$0.60.                                      |
| TypeSafe  | jev                            | none    | Confirmed unchanged: $0.042/MTok input (4.2e-8/token), output free; `jev-1.14.0` already covered by the existing versioned-ID `matchPattern`. No version beyond 1.14.0 announced. |
