`cost.rs`: Logic duplicated with `packages/shared/src/server/pricing-tiers/{matcher,calculateModelUsageCosts}.ts`. Keep logic in sync.
`window.rs`: Logic duplicated with `web/src/features/ai-gateway/fns/gatewaySpendLimitWindow.ts`. Keep logic in sync.

After changing the TypeScript cost calculation, regenerate `ai-gateway/tests/fixtures/cost-cases.json`:
`pnpm --filter @langfuse/shared run test gatewayCostFixture -u`.

Counter keys start with `gateway-spend:`; nothing else may write under that prefix. Total counters expire after 30 idle days and are restored from Web's recorded spend (`restore.rs`); the Redis must still not evict, since a counter younger than that is never restored (see README "Budgets").
