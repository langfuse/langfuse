# AI Gateway

- The `/resolve` API path is latency-critical; it should stay under 10ms.
- When changing the core flow or provider specifics, keep the end-to-end suites in `web/src/__e2e__/ai-gateway/` passing (`pnpm --filter web run test:e2e:ai-gateway`; CI runs them in `test-ai-gateway-e2e`).
