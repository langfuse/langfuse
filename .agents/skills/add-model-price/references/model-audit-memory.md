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

Audit date: 2027-01-02. Trigger: scheduled run. Re-verified the full active
Anthropic Claude lineup, OpenAI lineup, Google Gemini lineup, and TypeSafe Jev
against official sources.

Two pricing entries updated, no removals, no `types.ts` changes. The
2027-01-01 introductory-to-standard pricing step for the Gemini 3.x flash
trio (announced and tracked since the prior audit) came due:

- `gemini-3.6-flash` — input/output/cache-read doubled across Standard,
  Priority, and Flex tiers ($0.75→$1.50 input, $3.75→$7.50 output,
  $0.075→$0.15 cache read, and proportionally for Priority/Flex); grounding
  unchanged at $14/1K queries. Confirmed on `aistudio.google.com/docs/pricing`
  (redirected from `ai.google.dev/pricing`), which shows both the pre- and
  post-2027-01-01 rates explicitly.
- `gemini-3.8-flash` — same change, same source.
- `gemini-3.7-flash` left unchanged: it auto-routes to `gemini-3.8-flash` and
  has no pricing-page row of its own to confirm the same step against. See
  "Auto-routed IDs" in `provider-sources-and-price-keys.md`; unresolved.

Every other active price, tier, and lifecycle date across Anthropic, OpenAI,
and Google Gemini re-confirmed unchanged from the 2026-12-23 snapshot
(full table below). The `jev-1.16.0` introductory-pricing window (previously a
known gap) has also passed, resolving that gap with no code change needed.

| Provider  | Model                                 | Change  | Comments                                                                      |
| --------- | -------------------------------------- | ------- | ------------------------------------------------------------------------------ |
| Google    | gemini-3.6-flash                      | updated | Introductory step passed 2027-01-01: $1.50/$7.50/$0.15 Standard (was $0.75/$3.75/$0.075); Priority/Flex doubled proportionally; grounding unchanged. |
| Google    | gemini-3.8-flash                      | updated | Same step as gemini-3.6-flash; same source.                                   |
| Google    | gemini-3.7-flash                      | none    | Unresolved: no pricing-page row of its own; auto-routes to gemini-3.8-flash; left at old introductory rate pending official evidence. |
| Anthropic | claude-sonnet-5-6                     | none    | Confirmed unchanged: $2/$10 Standard, cache write $2.50(5m)/$4(1h), cache read $0.10 (0.05x). |
| Anthropic | claude-opus-5-6                       | none    | Confirmed unchanged: $4/$20, cache write $5(5m)/$8(1h), cache read $0.20 (0.05x); Fast mode $8/$40 confirmed available only via Claude Models on Google Cloud (both Anthropic- and Google-managed), not the direct Messages API; no Foundry `-fast` ID. |
| Anthropic | claude-opus-5-5                       | none    | Confirmed unchanged: $4/$20, cache read $0.20 (0.05x); Fast mode $8/$40, available directly on the Messages API. |
| Anthropic | claude-opus-5                         | none    | Confirmed unchanged: $5/$25, cache read $0.50; Fast mode $10/$50 (research preview, beta header required). |
| Anthropic | claude-opus-4-8                       | none    | Confirmed unchanged: $5/$25, cache read $0.50; no Fast mode tier.             |
| Anthropic | claude-opus-4-7                       | none    | Confirmed unchanged: $5/$25, cache read $0.50; no Fast mode tier.             |
| Anthropic | claude-opus-4-6                       | none    | Confirmed unchanged: $5/$25, cache read $0.50; no Fast mode tier.             |
| Anthropic | claude-opus-4-5-20251101              | none    | Confirmed unchanged: $5/$25, cache read $0.50; still Deprecated, retires 2027-01-22 (not yet due). |
| Anthropic | claude-fable-5-2                      | none    | Confirmed unchanged: $8/$40, cache read $0.20 (0.025x), 5m $10, 1h $16.       |
| Anthropic | claude-mythos-5-2                     | none    | Confirmed unchanged: same rates as Fable 5.2; Fast mode $16/$80.              |
| Anthropic | claude-fable-5-1                      | none    | Confirmed unchanged: $10/$50, cache read $0.25 (0.025x), 5m $12.50, 1h $20.   |
| Anthropic | claude-mythos-5-1                     | none    | Confirmed unchanged: same rates as Fable 5.1.                                |
| Anthropic | claude-fable-5                        | none    | Confirmed unchanged: $10/$50, cache read $1 (standard 0.1x), 5m $12.50, 1h $20. |
| Anthropic | claude-mythos-5                       | none    | Confirmed unchanged: same rates as Fable 5.                                  |
| Anthropic | claude-sonnet-5-5                     | none    | Confirmed unchanged: $2/$10, cache read $0.10 (0.05x).                        |
| Anthropic | claude-sonnet-5                       | none    | Confirmed unchanged: $2/$10 standard (cancelled Sep 2026 increase stays cancelled, pricing-page footnote reconfirmed verbatim). |
| Anthropic | claude-sonnet-4-6                     | none    | Confirmed unchanged: $3/$15, cache read $0.30.                                |
| Anthropic | claude-haiku-5-5                      | none    | Confirmed unchanged: <=100K $0.10/$0.50; >100K $0.50/$2.50 (5x tier).         |
| Anthropic | claude-haiku-4-5-20251001             | none    | Confirmed unchanged: $1/$5, cache read $0.10. Still only a floor date, no dated retirement. |
| OpenAI    | gpt-6.3-astra                         | none    | Confirmed unchanged: $8/$0.40(cache read)/$40 Standard; Large Context 2x/2x/1.5x; Fast mode 2x Standard at either context length; cache writes 1.25x(30m)/2.5x(12h) input; no Ultrafast or Flex tier. |
| OpenAI    | gpt-6.2-cyber                         | none    | Confirmed unchanged: Standard $40/$2(cache read)/$200, cache writes $50(30m)/$100(12h); Large Context $80/$4/$300, cache writes $100(30m)/$200(12h). Gated access, not selectable. |
| OpenAI    | gpt-6.2-astra                         | none    | Confirmed unchanged: $8/$0.40/$40 Standard; Large Context 2x/2x/1.5x; Ultrafast 3x promo through 2027-02-28 then 6x; no Flex tier. |
| OpenAI    | gpt-6.2-sol                           | none    | Confirmed unchanged: $2/$0.10/$10.                                            |
| OpenAI    | gpt-6-astra                           | none    | Confirmed unchanged: $10/$1(cache)/$50, Large Context 2x/2x/1.5x; Ultrafast/Fast/Flex tiers unchanged. |
| OpenAI    | gpt-6-sol                             | none    | Confirmed unchanged: $2/$0.20/$10.                                            |
| OpenAI    | gpt-6.1-sol                           | none    | Confirmed unchanged: $2/$0.10/$10; Ultrafast $12/$0.60/$60.                   |
| OpenAI    | gpt-6.1-terra                         | none    | Confirmed unchanged: $1/$0.05/$5.                                             |
| OpenAI    | gpt-6-luna                            | none    | Confirmed unchanged: $0.10/$0.01/$0.50.                                       |
| OpenAI    | gpt-6-cyber                           | none    | Confirmed unchanged: Standard $20/$2(cache)/$100, cache writes $25(30m)/$50(12h); Large Context $40/$4/$150, cache writes $50(30m)/$100(12h). |
| OpenAI    | gpt-5.6-sol                           | none    | Confirmed unchanged: $5/$0.50/$30 (post-promo price).                         |
| OpenAI    | gpt-5.6-terra                         | none    | Confirmed unchanged: $2/$0.20/$12.                                            |
| OpenAI    | gpt-5.6-luna                          | none    | Confirmed unchanged: $0.20/$0.02/$1.20.                                       |
| OpenAI    | gpt-5.6-cyber                         | none    | Confirmed unchanged: Standard $12.50/$1.25(cache)/$75, cache writes $15.625(30m)/$31.25(12h). |
| OpenAI    | gpt-5.5                               | none    | Confirmed unchanged: $5/$0.50/$30.                                            |
| OpenAI    | gpt-5.5-pro                           | none    | Confirmed unchanged: $30/$180 short context.                                  |
| OpenAI    | gpt-5.4                               | none    | Confirmed unchanged: $2.50/$0.25/$15.                                         |
| OpenAI    | gpt-5.4-pro                           | none    | Confirmed unchanged: $30/$180, same shape as gpt-5.5-pro.                     |
| OpenAI    | gpt-5.4-mini                          | none    | Confirmed unchanged: $0.75/$0.075/$4.50.                                      |
| OpenAI    | gpt-5.4-nano                          | none    | Confirmed unchanged: $0.20/$0.02/$1.25.                                       |
| OpenAI    | gpt-5.3-codex                         | none    | Confirmed unchanged; scheduled 2027-04-01 shutdown batch not yet due.         |
| OpenAI    | gpt-5.2                               | none    | Confirmed unchanged: $1.75/$0.175/$14.                                        |
| OpenAI    | gpt-5.1                               | none    | Confirmed unchanged: $1.25/$0.125/$10.                                        |
| OpenAI    | gpt-4.1                               | none    | Confirmed unchanged: $2/$0.50/$8.                                             |
| OpenAI    | gpt-4.1-mini                          | none    | Confirmed unchanged: $0.40/$0.10/$1.60.                                       |
| OpenAI    | gpt-4o                                | none    | Confirmed unchanged: $2.50/$1.25/$10.                                         |
| OpenAI    | gpt-4o-mini                           | none    | Confirmed unchanged: $0.15/$0.075/$0.60.                                      |
| Google    | gemini-4-carbon                       | none    | Confirmed unchanged: $4/$20/$0.20(cache read, 5%) Standard; Priority 1.8x ($7.20/$36/$0.36); grounding $14/1K. |
| Google    | gemini-4-neon                         | none    | Confirmed unchanged: $3/$15/$0.15 Standard; Priority 1.8x; grounding $14/1K. Vertex cache-write pricing still future-dated (2027-01-12, not yet due). |
| Google    | gemini-4-hydrogen                     | none    | Confirmed unchanged: $1.50/$7.50/$0.075 Standard; Priority 1.8x; grounding $14/1K. Vertex cache-write pricing still future-dated (2027-01-12). |
| Google    | gemini-helium                         | none    | Confirmed unchanged: $1.50/$7.50/$0.075(cache read, 5%) Standard; Priority 1.8x; Flex 0.5x.  |
| Google    | gemini-3.5-flash-lite                 | none    | Confirmed unchanged: $0.30/$2.50/$0.03(cache read).                           |
| Google    | gemini-3.1-pro-preview                | none    | Confirmed unchanged: <=200K $2/$12/$0.20; >200K $4/$18/$0.40; Priority 1.8x.  |
| Google    | gemini-3.1-flash-lite                 | none    | Confirmed unchanged: $0.25(text/image)/$0.50(audio) input, $1.50 output, cache read $0.025/$0.05; scheduled shutdown 2027-05-07 not yet due. |
| Google    | gemini-3-flash-preview                | none    | Confirmed unchanged: $0.50(text/image)/$1.00(audio) input, $3 output, cache read $0.05/$0.10. |
| Google    | gemini-2.5-flash-lite                 | none    | Confirmed unchanged: $0.10(text/image)/$0.30(audio) input, $0.40 output, cache read $0.01/$0.03, grounding $35/1K. |
| TypeSafe  | jev                                   | none    | Confirmed unchanged family rate: $0.042/MTok input (4.2e-8/token), output free. `jev-1.16.0`'s introductory price window ended 2026-12-31 UTC; family rate now correct for it too (gap resolved). |
