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

Audit date: 2026-12-12. Scope: the OpenAI pricing aggregate table (full
gpt-4.1/gpt-4o/gpt-5.x/gpt-6.x lineup), the active Anthropic Claude lineup, and
TypeSafe Jev, plus the due OpenAI "GPT-5 and o3" shutdown batch and a check for
newly released major models across OpenAI, Anthropic, and Google Gemini.

Two real changes: the OpenAI "GPT-5 and o3" shutdown batch (announced
2026-06-11, dated 2026-12-11) is now past due — the deprecations page lists
`gpt-5`, `gpt-5-2025-08-07`, `gpt-5-mini`, `gpt-5-mini-2025-08-07`,
`gpt-5-nano`, `gpt-5-nano-2025-08-07`, `o3`, and `o3-2025-04-16` as the shut
down IDs in `openAIModels`, each removed with a recommended replacement of
`gpt-6.2-sol` (or `gpt-6.1-terra`/`gpt-6-luna` for the mini/nano tiers). The
same batch also shut down `gpt-5-pro`, `gpt-5-pro-2025-10-06`, `o3-pro`, and
`o3-pro-2025-06-10`, which were already absent from `openAIModels`, so no
array action was needed for those four. Second, OpenAI's pricing page listed a
new flagship model, `gpt-6.3-astra`, confirmed on its own model page (not a
catalog-only hallucination): added to `default-model-prices.json` and to
`openAIModels` (not first). See the `gpt-6.3-astra` bullet in
`provider-sources-and-price-keys.md` for its exact tier shape.

Anthropic's pricing and deprecations pages re-confirmed the full active Claude
lineup unchanged and no new dated retirement beyond the already-tracked
`claude-opus-4-5-20251101` (2027-01-22, not yet due). Google's Gemini model
lifecycle page re-confirmed `gemini-4-argon` (shuts down 2026-12-15, not yet
due), `gemini-2.5-pro`/`gemini-2.5-flash` (still only "Deprecated", unresolved
pending a human default pick), and surfaced no new Gemini generation beyond
the already-priced Gemini 4/3.x lineup (the newly observed `gemini-4-live`,
`gemini-4-live-translate`, `gemini-nano-banana-*`, `gemini-transcribe-*`,
`genie-4`, `gemini-robotics-*`, `deep-research-*`, and `antigravity-*` IDs are
Live/image/audio/agent-product models, out of scope per
`provider-sources-and-price-keys.md`). TypeSafe Jev is unchanged at 1.14.0
with no newer version announced. AWS Bedrock numeric pricing still could not
be re-confirmed (known blocker).

| Provider  | Model                      | Change  | Comments                                                                      |
| --------- | --------------------------- | ------- | ------------------------------------------------------------------------------ |
| OpenAI    | gpt-6.3-astra               | added   | New flagship: $8/$0.40(cache read)/$40 Standard, identical to `gpt-6.2-astra`; Large Context (>272K) 2x/2x/1.5x; Fast mode 2x Standard at either context length; cache writes 1.25x (30m)/2.5x (12h) input; no Ultrafast or Flex tier; 1,050,000 context, 128,000 max output. Added to `openAIModels` (not first). |
| OpenAI    | gpt-6.2-astra               | none    | Confirmed unchanged: $8/$0.40/$40 Standard; Large Context 2x/2x/1.5x; Ultrafast 3x promo through 2027-02-28 then 6x; no Flex tier. |
| OpenAI    | gpt-6.2-sol                 | none    | Confirmed unchanged: $2/$0.10/$10.                                            |
| OpenAI    | gpt-6-astra                 | none    | Confirmed unchanged: $10/$1(cache)/$50, Large Context 2x/2x/1.5x; Ultrafast/Fast/Flex tiers unchanged. |
| OpenAI    | gpt-6-sol                   | none    | Confirmed unchanged: $2/$0.20/$10.                                            |
| OpenAI    | gpt-6.1-sol                 | none    | Confirmed unchanged: $2/$0.10/$10; Ultrafast $12/$0.60/$60.                   |
| OpenAI    | gpt-6.1-terra               | none    | Confirmed unchanged: $1/$0.05/$5.                                             |
| OpenAI    | gpt-6-luna                  | none    | Confirmed unchanged: $0.10/$0.01/$0.50.                                       |
| OpenAI    | gpt-5.6-sol                 | none    | Confirmed unchanged: $5/$0.50/$30 (post-promo price).                         |
| OpenAI    | gpt-5.6-terra               | none    | Confirmed unchanged: $2/$0.20/$12.                                            |
| OpenAI    | gpt-5.6-luna                | none    | Confirmed unchanged: $0.20/$0.02/$1.20.                                       |
| OpenAI    | gpt-5.5                     | none    | Confirmed unchanged: $5/$0.50/$30.                                            |
| OpenAI    | gpt-5.4                     | none    | Confirmed unchanged: $2.50/$0.25/$15.                                         |
| OpenAI    | gpt-5.4-mini                | none    | Confirmed unchanged: $0.75/$0.075/$4.50.                                      |
| OpenAI    | gpt-5.4-nano                | none    | Confirmed unchanged: $0.20/$0.02/$1.25.                                       |
| OpenAI    | gpt-5.2                     | none    | Confirmed unchanged: $1.75/$0.175/$14.                                        |
| OpenAI    | gpt-5.1                     | none    | Confirmed unchanged: $1.25/$0.125/$10.                                        |
| OpenAI    | gpt-4.1                     | none    | Confirmed unchanged: $2/$0.50/$8.                                             |
| OpenAI    | gpt-4.1-mini                | none    | Confirmed unchanged: $0.40/$0.10/$1.60.                                       |
| OpenAI    | gpt-4o                      | none    | Confirmed unchanged: $2.50/$1.25/$10.                                         |
| OpenAI    | gpt-4o-mini                 | none    | Confirmed unchanged: $0.15/$0.075/$0.60.                                      |
| OpenAI    | gpt-5                       | removed | Shut down 2026-12-11 (deprecations page, notice given 2026-06-11); replacement `gpt-6.2-sol`. Removed from `openAIModels`; pricing entry kept. |
| OpenAI    | gpt-5-2025-08-07            | removed | Same batch as `gpt-5`, same replacement. Removed from `openAIModels`; pricing entry kept. |
| OpenAI    | gpt-5-mini                  | removed | Shut down 2026-12-11; replacement `gpt-6.1-terra`. Removed from `openAIModels`; pricing entry kept. |
| OpenAI    | gpt-5-mini-2025-08-07       | removed | Same batch as `gpt-5-mini`, same replacement. Removed from `openAIModels`; pricing entry kept. |
| OpenAI    | gpt-5-nano                  | removed | Shut down 2026-12-11; replacement `gpt-6-luna`. Removed from `openAIModels`; pricing entry kept. |
| OpenAI    | gpt-5-nano-2025-08-07       | removed | Same batch as `gpt-5-nano`, same replacement. Removed from `openAIModels`; pricing entry kept. |
| OpenAI    | o3                          | removed | Shut down 2026-12-11; replacement `gpt-6.2-sol`. Removed from `openAIModels`; pricing entry kept. |
| OpenAI    | o3-2025-04-16               | removed | Same batch as `o3`, same replacement. Removed from `openAIModels`; pricing entry kept. |
| Anthropic | claude-opus-5-5             | none    | Confirmed unchanged: $4/$20, cache read $0.20 (0.05x); Fast mode $8/$40.      |
| Anthropic | claude-opus-5               | none    | Confirmed unchanged: $5/$25, cache read $0.50; Fast mode $10/$50 (research preview). |
| Anthropic | claude-opus-4-8             | none    | Confirmed unchanged: $5/$25, cache read $0.50; no Fast mode tier.             |
| Anthropic | claude-opus-4-7             | none    | Confirmed unchanged: $5/$25, cache read $0.50; no Fast mode tier.             |
| Anthropic | claude-opus-4-6             | none    | Confirmed unchanged: $5/$25, cache read $0.50; no Fast mode tier.             |
| Anthropic | claude-opus-4-5-20251101    | none    | Confirmed unchanged: $5/$25, cache read $0.50; still Deprecated, retires 2027-01-22 (not yet due). |
| Anthropic | claude-fable-5-2            | none    | Confirmed unchanged: $8/$40, cache read $0.20 (0.025x), 5m $10, 1h $16.       |
| Anthropic | claude-mythos-5-2           | none    | Confirmed unchanged: same rates as Fable 5.2; Fast mode $16/$80.              |
| Anthropic | claude-fable-5-1            | none    | Confirmed unchanged: $10/$50, cache read $0.25 (0.025x), 5m $12.50, 1h $20.   |
| Anthropic | claude-mythos-5-1           | none    | Confirmed unchanged: same rates as Fable 5.1.                                |
| Anthropic | claude-fable-5              | none    | Confirmed unchanged: $10/$50, cache read $1 (standard 0.1x), 5m $12.50, 1h $20. |
| Anthropic | claude-mythos-5             | none    | Confirmed unchanged: same rates as Fable 5.                                  |
| Anthropic | claude-sonnet-5-5           | none    | Confirmed unchanged: $2/$10, cache read $0.10 (0.05x).                        |
| Anthropic | claude-sonnet-5             | none    | Confirmed unchanged: $2/$10 standard (cancelled Sep 2026 increase is now permanent per the pricing page footnote). |
| Anthropic | claude-sonnet-4-6           | none    | Confirmed unchanged: $3/$15, cache read $0.30.                                |
| Anthropic | claude-haiku-5-5            | none    | Confirmed unchanged: <=100K $0.10/$0.50; >100K $0.50/$2.50 (5x tier).         |
| Anthropic | claude-haiku-4-5-20251001   | none    | Confirmed unchanged: $1/$5, cache read $0.10. Still only a "not sooner than Oct 15, 2026" floor, no dated retirement. |
| TypeSafe  | jev                          | none    | Confirmed unchanged: $0.042/MTok input (4.2e-8/token), output free; no version beyond 1.14.0 announced. |
