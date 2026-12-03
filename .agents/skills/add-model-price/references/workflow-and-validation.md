# Workflow and validation

## Step-by-step workflow

### 1. Fetch official pricing

Collect input, output, cache-write, cache-read, long-context or conditional prices, and every model ID variant Langfuse should match, from the official sources in [provider-sources-and-price-keys.md](provider-sources-and-price-keys.md).

Read [provider-usage-key-matrix.md](provider-usage-key-matrix.md), then compare
the official provider usage object, Langfuse ingestion normalization, and a
mature sibling pricing entry. Record every supported semantic bucket and all
aliases Langfuse may persist before editing.

### 2. Generate a lowercase ID

Run `uuidgen` and lowercase the output.

### 3. Create or update the entry

Copy the closest mature template named in the usage-key matrix (`gpt-5.6-sol`, `claude-opus-4-8`, `gemini-3.1-pro-preview`) from `worker/src/constants/default-model-prices.json`, add the new entry near related models, and refresh `updatedAt` when editing an existing entry.

### 4. Update shared model types when needed

If the model should be available in playground or LLM-as-judge flows, add it to
the correct array in `packages/shared/src/server/llm/types.ts`
(`anthropicModels`, `openAIModels`, `vertexAIModels`, `googleAIStudioModels`).

Do not add a new model as the first entry in one of these arrays. The first
entry is used as a default model in some test or evaluation paths, and newer
models may not be available to all users yet.

These arrays feed the model picker in the playground, evaluator, and default
model settings. When a provider shuts down a model, remove it from the arrays
so users are not offered a model that fails, but keep its pricing entry so
historical traces keep their costs. See "Selectable Model Availability" in
[automated-audit.md](automated-audit.md) for the removal criteria.

### 5. Validate the result

```bash
node .agents/skills/add-model-price/scripts/validate-pricing-file.mjs
node .agents/skills/add-model-price/scripts/validate-pricing-file.mjs \
  --base /path/to/default-model-prices-before.json
```

The first run checks structural invariants for the whole catalog: unique IDs and model names, valid regexes and timestamps, exactly one default tier with priority `0` and no conditions, non-default tiers with priority above `0` and at least one condition, unique tier priorities and names, non-empty prices, and the same usage keys in every tier. The `--base` run also checks `e-6` notation and complete equal-price alias families for entries changed against the pre-change file.

## Testing model matching

Before finishing any `matchPattern` change, run the bundled tester with representative accepted and rejected IDs for every provider format the regex should cover:

```bash
node .agents/skills/add-model-price/scripts/test-match-pattern.mjs --model <modelName> --accept <sample...> --reject <sample...>
```

Formats to consider: an optional provider prefix (`openai/`, `anthropic/`, `google/` or `googleai/`); Bedrock region prefixes and the `-v1(:0)?` suffix (see "Model IDs" and "Two Bedrock endpoints" in the provider sources); and Vertex `@<version>` suffixes. Anchor with `^...$` and escape `.`.

## Common mistakes

- Guessing prices instead of using official provider docs
- Using MTok values directly instead of per-token values
- Forgetting the `_tier_default` suffix on the default tier ID
- Forgetting to escape regex metacharacters such as `.`
- Forgetting to refresh `updatedAt`
- Copying an older model's partial price-key set without checking current
  provider usage fields and Langfuse ingestion aliases
