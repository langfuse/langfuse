# Security review checklist

For each bullet, confirm it does not apply or that the mitigation is in the
diff. Topic files own the detail.

## URLs and outbound requests

See [outbound-url-validation.md](outbound-url-validation.md).

- A URL, host, `endpoint`, `baseURL`, or webhook target that becomes a request
  destination needs save-time and use/connection-time validation. Raw
  `fetch(userUrl)` or SDK init with `endpoint: userUrl` without it is a finding.
- A new integration with an admin-configured host (webhook, storage backend,
  LLM provider, image proxy) needs its own env exemption trio on self-hosted
  and strict Cloud enforcement.
- Redirects on a user-controlled URL go through `fetchWithSecureRedirects`.

## Tenant isolation

This list is the canonical copy; the code-review checklist points here.

- Every Prisma query on a project-scoped table filters `projectId`
  (`where: { id, projectId }`).
- Every ClickHouse query on a project-scoped table (traces, observations,
  scores, events, sessions, ...) filters `project_id = {projectId: String}`.
- New tRPC procedures use `protectedProjectProcedure` (or equivalent) and call
  `throwIfNoProjectAccess` with the right scope.
- New public API routes go through `withMiddlewares` +
  `createAuthedProjectAPIRoute` (or the organization variant) with the right
  scope.

## Secrets

- New secrets are encrypted at rest (`encrypt`/`decrypt` from
  `@langfuse/shared/encryption`) and omitted from responses (Prisma
  `select`/`omit`) and logs.
- A new field in a config blob or entity that a read route returns, or a new
  converter branch, follows [secret-read-paths.md](secret-read-paths.md).

## Audit logging

- Sensitive mutations (integration config, role or scope changes, exports,
  deletions) emit `auditLog` with the right `action` and `resourceType`, as in
  `web/src/features/blobstorage-integration/blobstorage-integration-router.ts`.

## Client telemetry

- Analytics, browser monitoring, replay, logs, or network capture that could
  send customer-controlled values to a third party follows
  [client-telemetry-privacy.md](client-telemetry-privacy.md).

## Negative tests

- Security-sensitive surfaces need tests that prove blocked inputs fail
  (private IPs, cross-tenant ids, missing scope, `http:` on Cloud). Missing
  negative coverage is a finding.
