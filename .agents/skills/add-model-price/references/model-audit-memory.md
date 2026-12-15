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

Audit date: 2026-12-15. Scope: the OpenAI pricing aggregate table (full
gpt-4.1/gpt-4o/gpt-5.x/gpt-6.x lineup plus the Cyber specialized models), the
active Anthropic Claude lineup, the Gemini 4 family plus the active Gemini 3.x
Flash tier, TypeSafe Jev, the due `gemini-4-argon` Google AI Studio
discontinuation, and a check for any new OpenAI deprecation batch or newly
released major model across OpenAI, Anthropic, and Google Gemini.

One real change: `gemini-4-argon`'s Google AI Studio discontinuation
(scheduled 2026-12-15) is now in effect — the Gemini models page states it is
"deprecated" and, "Effective December 15, 2026, it will no longer be
available to select in Google AI Studio," auto-routing to `gemini-4-carbon`.
Removed from `googleAIStudioModels`; its pricing entry is kept (unchanged,
still identical to `gemini-4-carbon`'s rates). Left in `vertexAIModels`
because the Vertex AI lifecycle page is unreachable (redirects outside the
allowed WebFetch domains), so its Vertex retirement status stays unresolved.

Every other checked price and tier re-confirmed unchanged against official
sources fetched this run. OpenAI's deprecations page re-confirmed the same
upcoming batches already tracked (2027-01-14 GPT-4o/4.1 series, 2027-04-01
gpt-5.3-codex/gpt-5.4-nano/gpt-5.1 batch) and surfaced no new batch or new
flagship model. Anthropic's pricing and deprecations pages re-confirmed the
full active Claude lineup unchanged, including the Claude Sonnet 5 standard
pricing footnote (the September 2026 increase stays cancelled) and the
Fast-mode/cache-hit-multiplier exceptions, with no new dated retirement beyond
`claude-opus-4-5-20251101` (2027-01-22, not yet due). Gemini's pricing page
re-confirmed `gemini-3.8-flash`/`gemini-3.6-flash` introductory pricing
($0.75/$3.75) stepping up to $1.50/$7.50 on 2027-01-01 (not yet due) and
surfaced no new Gemini generation. `gemini-2.5-pro` and `gemini-2.5-flash`
pricing could not be re-confirmed this run — the Paid-tier pricing page
returned no row for either (consistent with the known access-restriction
notice for existing users only) — so their existing entries are left
unchanged with price confirmation `No`. TypeSafe Jev is unchanged at 1.14.0
with no newer version announced. AWS Bedrock and Vertex AI numeric pricing
still could not be re-confirmed (known blockers).

| Provider  | Model                      | Change  | Comments                                                                      |
| --------- | --------------------------- | ------- | ------------------------------------------------------------------------------ |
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
| OpenAI    | gpt-5.4                     | none    | Confirmed unchanged: $2.50/$0.25/$15.                                         |
| OpenAI    | gpt-5.4-mini                | none    | Confirmed unchanged: $0.75/$0.075/$4.50.                                      |
| OpenAI    | gpt-5.4-nano                | none    | Confirmed unchanged: $0.20/$0.02/$1.25.                                       |
| OpenAI    | gpt-5.2                     | none    | Confirmed unchanged: $1.75/$0.175/$14.                                        |
| OpenAI    | gpt-5.1                     | none    | Confirmed unchanged: $1.25/$0.125/$10.                                        |
| OpenAI    | gpt-4.1                     | none    | Confirmed unchanged: $2/$0.50/$8.                                             |
| OpenAI    | gpt-4.1-mini                | none    | Confirmed unchanged: $0.40/$0.10/$1.60.                                       |
| OpenAI    | gpt-4o                      | none    | Confirmed unchanged: $2.50/$1.25/$10.                                         |
| OpenAI    | gpt-4o-mini                 | none    | Confirmed unchanged: $0.15/$0.075/$0.60.                                      |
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
| Google    | gemini-4-carbon             | none    | Confirmed unchanged: $4/$20/$0.20(cache read, 5%) Standard; Priority 1.8x ($7.20/$36/$0.36); grounding $14/1K. |
| Google    | gemini-4-neon               | none    | Confirmed unchanged: $3/$15/$0.15 Standard; Priority 1.8x; grounding $14/1K.  |
| Google    | gemini-4-hydrogen           | none    | Confirmed unchanged: $1.50/$7.50/$0.075 Standard; Priority 1.8x; grounding $14/1K. |
| Google    | gemini-4-argon              | removed | Google AI Studio discontinuation effective 2026-12-15 (models page); price unchanged ($4/$20/$0.20, matches `gemini-4-carbon`). Removed from `googleAIStudioModels`; pricing entry kept; still in `vertexAIModels` pending Vertex lifecycle confirmation. |
| Google    | gemini-3.8-flash            | none    | Confirmed unchanged: $0.75/$3.75 introductory through 2026-12-31, steps to $1.50/$7.50 on 2027-01-01 (not yet due). |
| Google    | gemini-3.6-flash            | none    | Confirmed unchanged: same introductory schedule as gemini-3.8-flash.          |
| Google    | gemini-3.5-flash-lite       | none    | Confirmed unchanged: $0.30/$2.50/$0.03(cache read).                           |
| Google    | gemini-3.1-pro-preview      | none    | Confirmed unchanged: <=200K $2/$12/$0.20; >200K $4/$18/$0.40.                 |
| Google    | gemini-3.1-flash-lite       | none    | Confirmed unchanged: $0.25(text/image)/$0.50(audio) input, $1.50 output, cache read $0.025/$0.05. |
| Google    | gemini-3-flash-preview      | none    | Confirmed unchanged: $0.50(text/image)/$1.00(audio) input, $3 output, cache read $0.05/$0.10. |
| Google    | gemini-2.5-flash-lite       | none    | Confirmed unchanged: $0.10(text/image)/$0.30(audio) input, $0.40 output, cache read $0.01/$0.03, grounding $35/1K. |
| Google    | gemini-2.5-pro              | none    | Not re-confirmed: Paid-tier pricing page returned no row this run (access-restricted to existing users). Existing entry ($1.25/$10 Standard, $2.50/$15 Large Context) left unchanged. |
| Google    | gemini-2.5-flash            | none    | Not re-confirmed: same access-restriction gap as gemini-2.5-pro. Existing entry ($0.30/$2.50) left unchanged. |
| TypeSafe  | jev                          | none    | Confirmed unchanged: $0.042/MTok input (4.2e-8/token), output free; no version beyond 1.14.0 announced. |
