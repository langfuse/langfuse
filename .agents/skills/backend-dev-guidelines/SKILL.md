---
name: backend-dev-guidelines
description: Use when building or reviewing Langfuse backend code (tRPC, public REST API, worker queues, Prisma or ClickHouse access, shared schemas). Holds the judgment calls code cannot show.
---

# Backend development guidelines

Where routers, public routes, processors, and contracts live is in
`web/AGENTS.md`, `worker/AGENTS.md`, and `packages/shared/AGENTS.md`. This skill
holds the decisions those files do not.

## Before designing

- Adding a field, option, flag, enum member, env toggle, or one-caller branch to
  shared code, or concluding no change is needed: read
  [references/new-concepts.md](references/new-concepts.md) first.
- User-supplied URLs, outbound HTTP, new integrations, secrets, RBAC, or
  redirects: load the [security-review](../security-review/SKILL.md) skill first.

## Tenant isolation

- Filter every project-scoped query by `projectId`, including lookups by entity
  id. `protectedProjectProcedure` in `web/src/server/api/trpc.ts` only checks
  that the user belongs to the input `projectId`; it does not scope your queries.
  Public API handlers take the project from the API key (`auth.scope.projectId`),
  never from the request.
- Prisma tenancy is not lint-checked; ClickHouse reads are (see below).

## Auth, rate limits, validation

- tRPC: pick the procedure from `web/src/server/api/trpc.ts` by scope
  (`protectedProjectProcedure`, `protectedOrganizationProcedure`,
  `authenticatedProcedure`, `adminProcedure`); add role and entitlement checks
  with `throwIfNoProjectAccess` / `throwIfNoEntitlement`.
- Public API: `createAuthedProjectAPIRoute`
  (`web/src/features/public-api/server/`) does API-key auth, rate limiting
  (`rateLimitResource`, default `public-api`), and Zod parsing of query, body,
  and response. Wrap handlers with `withMiddlewares`, or the
  `withStablePublicApiMiddlewares` / `withUnstablePublicApiMiddlewares` variants
  that set the error contract.

## Data access

- Postgres (Prisma) holds transactional and config data; ClickHouse holds
  traces, observations, scores, and events.
- Prisma directly is fine for simple CRUD. Writes to some models are restricted
  to their repository files (`packages/config-oxlint/prismaWriters.js`).
- ClickHouse: new code reads through repository functions in
  `packages/shared/src/server/repositories/` or the query AST, which injects
  single-project tenancy (raw SQL is lint-banned). Migration, dedup, `is_deleted`,
  and mutation rules: the
  [`clickhouse-best-practices`](../clickhouse-best-practices/SKILL.md) skill.

## Public API contracts

- Additive field or filter: first classify the change as a new endpoint, an
  additive change, or a breaking replacement. Reuse the canonical predicate. On
  endpoints with field-group selection, reuse the field-group/projection path and
  the optional partial-row schema; elsewhere keep the strict response schema. No
  API-version-specific field sets, casts, or "must be selected" assertions unless
  compatibility requires them. Extend examples; do not replace them.
- Zod to Fern: `.nullish()` is `optional<nullable<T>>`, `.nullable()` is
  `nullable<T>`, `.optional()` is `optional<T>`, always present is `T`.

## Worker jobs

- Queue names and payload schemas live in `packages/shared/src/server/queues.ts`;
  keep payloads backward compatible across rolling deploys. Decide explicitly
  whether a failure should fail the job (and retry) or succeed with a recorded
  error.

## Configuration and observability

- Read config through the package env module (`web/src/env.mjs`,
  `worker/src/env.ts`, `packages/shared/src/env.ts`), not `process.env`.
- `NEXT_PUBLIC_LANGFUSE_CLOUD_REGION` set means Langfuse Cloud (`DEV` locally
  via `.env.dev.example`); unset means self-hosted, where paid features depend on
  `LANGFUSE_EE_LICENSE_KEY`. Gate cloud-only behavior on the region, not on
  `NODE_ENV`.
- Backend errors and traces go through `logger` / `traceException` to
  OpenTelemetry and Datadog, not `console.*`; Sentry is browser-only.

## Tests

- When code branches on env flags, feature flags, or fallback data paths, test
  both branches and write fixtures to the store each branch actually reads.
