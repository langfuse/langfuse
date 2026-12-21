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

Audit date: 2026-12-21. Trigger: a user hint that "opus and sonnet 5.6
shipped", confirmed via Anthropic's official pricing, model-lifecycle, and
Fast-mode pages. Scope: the full active Anthropic Claude lineup (pricing,
lifecycle, Fast mode, cache multipliers, both Bedrock endpoints), plus a
lighter re-confirmation pass over the OpenAI and Google Gemini lineups
already exhaustively audited on 2026-12-20 (full table below).

Two new GA models, four new pricing entries, two new selectable IDs, no
removals:

- `claude-sonnet-5-6` — GA, $2/$10 Standard, cache write $2.50 (5m) / $4 (1h),
  cache read $0.10 (0.05x, matching the Sonnet 5.5 cache-hit exception). Added
  to `default-model-prices.json` and `anthropicModels` (inserted after
  `claude-sonnet-5-5`, not first/default).
- `claude-sonnet-5-6-bedrock-regional` — new entry for the `us.` CRIS prefix,
  1.1x every Standard price per the official "10 percent premium" rule for
  Claude 4.5+ on non-`global` Bedrock endpoints. The base entry's
  `matchPattern` covers bare ID + `global.` only. AWS's `bedrock-runtime` "API
  model IDs" table confirms Sonnet 5.6 supports only the `global` and `us`
  CRIS prefixes (not `eu`/`jp`/`au`, unlike Sonnet 5.5 which supports all
  five) — the model is absent from `bedrock-mantle`'s supported-models table
  entirely, so it is reachable on Bedrock only through this endpoint.
- `claude-opus-5-6` — GA, $4/$20 Standard, cache write $5 (5m) / $8 (1h),
  cache read $0.20 (0.05x, matching the Opus 5.5 exception), plus a Fast mode
  tier at 2x Standard ($8/$40, cache read $0.40). Opus 5.6 Fast mode is
  confirmed unavailable on the direct Claude API (Messages API) and has no
  dedicated Microsoft Foundry `-fast` model ID — it exists only via Claude
  Models on Google Cloud (Anthropic-managed and Google-managed) — but the
  tier is still priced on this entry because a `speed: "fast"` request
  against this ID can only exist if a supporting platform processed it
  successfully. Added to `default-model-prices.json` and `anthropicModels`
  (inserted after `claude-opus-5-5-fast`, not first/default).
- `claude-opus-5-6-bedrock-regional` — same `us.`-only regional pattern and
  1.1x premium as the Sonnet 5.6 regional entry above, same AWS-table-backed
  CRIS prefix scoping (`global`/`us` only).

No `claude-opus-5-6-fast` top-level entry was added (unlike
`claude-opus-5-5-fast`): no official evidence of a dedicated Foundry "-fast"
model ID for Opus 5.6 exists.

Every other active Claude price, tier, and lifecycle date re-confirmed
unchanged, including the full active-model-deprecations table (only
`claude-opus-4-5-20251101` still scheduled, 2027-01-22, not yet due) and the
cache-hit-multiplier footnote exceptions. One pre-existing gap newly
identified and left unresolved rather than fixed (see "Known Gaps" in
`provider-sources-and-price-keys.md`): `claude-sonnet-5-5`'s existing entry
folds all five Bedrock prefixes into one untiered price with no 10% regional
premium split, which looks stale against the same official rule just applied
to the two new 5.6 entries — left unchanged to keep this run's diff scoped to
the confirmed Opus/Sonnet 5.6 release.

OpenAI and Gemini: a lighter re-confirmation pass (not the full 2026-12-20
exhaustive audit) found no changes anywhere — every tracked model's price,
tier, and lifecycle date matches the 2026-12-20 snapshot below, no new
deprecation batch, and no new major model.

| Provider  | Model                      | Change  | Comments                                                                      |
| --------- | --------------------------- | ------- | ------------------------------------------------------------------------------ |
| Anthropic | claude-sonnet-5-6            | added   | New GA model. $2/$10 Standard, cache write $2.50(5m)/$4(1h), cache read $0.10 (0.05x). Added to `default-model-prices.json` and `anthropicModels`. |
| Anthropic | claude-sonnet-5-6-bedrock-regional | added | New `us.`-only CRIS regional entry, 1.1x every Sonnet 5.6 Standard price. AWS table confirms only `global`/`us` prefixes supported (not `eu`/`jp`/`au`). |
| Anthropic | claude-opus-5-6              | added   | New GA model. $4/$20 Standard, cache write $5(5m)/$8(1h), cache read $0.20 (0.05x); Fast mode 2x ($8/$40, cache read $0.40) — priced despite Fast mode being unavailable on the direct Claude API (Google Cloud only). Added to `default-model-prices.json` and `anthropicModels`. No `-fast` top-level entry (no official dedicated Foundry ID). |
| Anthropic | claude-opus-5-6-bedrock-regional | added | New `us.`-only CRIS regional entry, 1.1x every Opus 5.6 Standard price. Same `global`/`us`-only AWS table scoping as Sonnet 5.6. |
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
| Anthropic | claude-sonnet-5-5           | none    | Confirmed unchanged: $2/$10, cache read $0.10 (0.05x). Known gap: no Bedrock regional-premium split (see above). |
| Anthropic | claude-sonnet-5             | none    | Confirmed unchanged: $2/$10 standard (cancelled Sep 2026 increase stays cancelled). |
| Anthropic | claude-sonnet-4-6           | none    | Confirmed unchanged: $3/$15, cache read $0.30.                                |
| Anthropic | claude-haiku-5-5            | none    | Confirmed unchanged: <=100K $0.10/$0.50; >100K $0.50/$2.50 (5x tier).         |
| Anthropic | claude-haiku-4-5-20251001   | none    | Confirmed unchanged: $1/$5, cache read $0.10. Still only a floor date, no dated retirement. |
| OpenAI    | gpt-6.3-astra               | none    | Confirmed unchanged: $8/$0.40(cache read)/$40 Standard; Large Context 2x/2x/1.5x; Fast mode 2x Standard at either context length; cache writes 1.25x (30m)/2.5x (12h) input; no Ultrafast or Flex tier. |
| OpenAI    | gpt-6.2-astra               | none    | Confirmed unchanged: $8/$0.40/$40 Standard; Large Context 2x/2x/1.5x; Ultrafast 3x promo through 2027-02-28 then 6x; no Flex tier. |
| OpenAI    | gpt-6.2-sol                 | none    | Confirmed unchanged: $2/$0.10/$10.                                            |
| OpenAI    | gpt-6-astra                 | none    | Confirmed unchanged: $10/$1(cache)/$50, Large Context 2x/2x/1.5x; Ultrafast/Fast/Flex tiers unchanged. |
| OpenAI    | gpt-6-sol                   | none    | Confirmed unchanged: $2/$0.20/$10.                                            |
| OpenAI    | gpt-6.1-sol                 | none    | Confirmed unchanged: $2/$0.10/$10; Ultrafast $12/$0.60/$60.                   |
| OpenAI    | gpt-6.1-terra               | none    | Confirmed unchanged: $1/$0.05/$5.                                             |
| OpenAI    | gpt-6-luna                  | none    | Confirmed unchanged: $0.10/$0.01/$0.50.                                       |
| OpenAI    | gpt-6-cyber                 | none    | Confirmed unchanged: Standard $20/$2(cache)/$100, cache writes $25(30m)/$50(12h); Large Context $40/$4/$150, cache writes $50(30m)/$100(12h). |
| OpenAI    | gpt-5.6-sol                 | none    | Confirmed unchanged: $5/$0.50/$30 (post-promo price).                         |
| OpenAI    | gpt-5.6-terra               | none    | Confirmed unchanged: $2/$0.20/$12.                                            |
| OpenAI    | gpt-5.6-luna                | none    | Confirmed unchanged: $0.20/$0.02/$1.20.                                       |
| OpenAI    | gpt-5.6-cyber               | none    | Confirmed unchanged: Standard $12.50/$1.25(cache)/$75, cache writes $15.625(30m)/$31.25(12h). |
| OpenAI    | gpt-5.5                     | none    | Confirmed unchanged: $5/$0.50/$30.                                            |
| OpenAI    | gpt-5.5-pro                 | none    | Confirmed unchanged: $30/$180 short context; first time explicitly checked (was in file but outside 2026-12-20's reporting scope). |
| OpenAI    | gpt-5.4                     | none    | Confirmed unchanged: $2.50/$0.25/$15.                                         |
| OpenAI    | gpt-5.4-mini                | none    | Confirmed unchanged: $0.75/$0.075/$4.50.                                      |
| OpenAI    | gpt-5.4-nano                | none    | Confirmed unchanged: $0.20/$0.02/$1.25.                                       |
| OpenAI    | gpt-5.3-codex               | none    | Confirmed unchanged; scheduled 2027-04-01 shutdown batch not yet due.         |
| OpenAI    | gpt-5.2                     | none    | Confirmed unchanged: $1.75/$0.175/$14.                                        |
| OpenAI    | gpt-5.1                     | none    | Confirmed unchanged: $1.25/$0.125/$10.                                        |
| OpenAI    | gpt-4.1                     | none    | Confirmed unchanged: $2/$0.50/$8.                                             |
| OpenAI    | gpt-4.1-mini                | none    | Confirmed unchanged: $0.40/$0.10/$1.60.                                       |
| OpenAI    | gpt-4o                      | none    | Confirmed unchanged: $2.50/$1.25/$10.                                         |
| OpenAI    | gpt-4o-mini                 | none    | Confirmed unchanged: $0.15/$0.075/$0.60.                                      |
| Google    | gemini-4-carbon              | none    | Confirmed unchanged: $4/$20/$0.20(cache read, 5%) Standard; Priority 1.8x ($7.20/$36/$0.36); grounding $14/1K. |
| Google    | gemini-4-neon               | none    | Confirmed unchanged: $3/$15/$0.15 Standard; Priority 1.8x; grounding $14/1K.  |
| Google    | gemini-4-hydrogen           | none    | Confirmed unchanged: $1.50/$7.50/$0.075 Standard; Priority 1.8x; grounding $14/1K. |
| Google    | gemini-helium               | none    | Confirmed unchanged: $1.50/$7.50/$0.075(cache read, 5%) Standard; Priority 1.8x; Flex 0.5x.  |
| Google    | gemini-3.8-flash            | none    | Confirmed unchanged: $0.75/$3.75 introductory through 2026-12-31, steps to $1.50/$7.50 on 2027-01-01 (not yet due). |
| Google    | gemini-3.6-flash            | none    | Confirmed unchanged: same introductory schedule as gemini-3.8-flash.          |
| Google    | gemini-3.5-flash-lite       | none    | Confirmed unchanged: $0.30/$2.50/$0.03(cache read).                           |
| Google    | gemini-3.1-pro-preview      | none    | Confirmed unchanged: <=200K $2/$12/$0.20; >200K $4/$18/$0.40.                 |
| Google    | gemini-3.1-flash-lite       | none    | Confirmed unchanged: $0.25(text/image)/$0.50(audio) input, $1.50 output, cache read $0.025/$0.05. |
| Google    | gemini-3-flash-preview      | none    | Confirmed unchanged: $0.50(text/image)/$1.00(audio) input, $3 output, cache read $0.05/$0.10. |
| Google    | gemini-2.5-flash-lite       | none    | Confirmed unchanged: $0.10(text/image)/$0.30(audio) input, $0.40 output, cache read $0.01/$0.03, grounding $35/1K. |
| TypeSafe  | jev                          | none    | Confirmed unchanged family rate: $0.042/MTok input (4.2e-8/token), output free. `jev-1.16.0`'s unrepresentable temporary introductory price still ends 2026-12-31 UTC (see Known Gaps). |
