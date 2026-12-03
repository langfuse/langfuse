# Secret read paths

## Threat

Feature read scopes (`automations:read`, `integrations:read`, and siblings) are
held by every project role, VIEWER included, so anything a read path returns
reaches the least-privileged member's browser.

JSON config blobs mix display fields with credentials: a webhook config carries
`secretKey` next to `displaySecretKey`, a repository-dispatch config carries
`githubToken` next to `displayGitHubToken`, integration configs carry encrypted
headers next to display values. Encryption at rest does not make these safe to
return; ciphertext widens the blast radius of an `ENCRYPTION_KEY` compromise.

The recurring bug: sanitization is written per type and wired into the write
path, while the read path keeps a catch-all fallback for "other types" that
ships the next type's credentials, hidden from the compiler by a type
assertion.

## Helpers and known-good code

- Per-type allowlist sanitizers such as `convertToSafeWebhookConfig` and
  `convertToSafeGitHubDispatchConfig` (`packages/shared/src/domain/automations.ts`),
  with `Safe*` schemas defined as `FullSchema.omit({ <secrets> })` so the type
  and the field allowlist derive from one declaration.
- `getActionById` (sanitized, client-facing) vs `getActionByIdWithSecrets`
  (raw, execution paths only) in
  `packages/shared/src/server/repositories/automation-repository.ts`.
  `convertActionToDomain` there is the model: exhaustive switch, per-type
  allowlist, projection fallback, one converter behind every automations read
  route and the create/update responses.
- Column-level secrets: the client-wide `omit` block in
  `packages/shared/src/db.ts` hides them from every Prisma result; delivery
  paths opt back in with `select`. Prefer this when the secret is its own
  column.
- `describe("automations read path secret redaction")` in
  `web/src/__tests__/server/automations-trpc.servertest.ts`: VIEWER read-path
  negative tests, including an unparsable config.

## Required

1. Sanitize in the shared repository or domain converter, not the route; one
   converter serves every read route and the mutation responses.
2. Dispatch exhaustively over the type union with a `never` default that
   throws, so a new member is a compile error until it has a sanitizer.
3. Build the safe object by allowlist, never by deleting known secrets.
4. Fail closed on unparsable values by projecting onto the safe schema's keys;
   legacy and hand-edited rows are the ones that skip a parse-gated sanitizer.
5. Add a read-path negative test as VIEWER for both list and single-item
   routes. A clean create/update response proves nothing about reads.

## Flag in review

- `as Safe*`, `as Public*`, or `as Redacted*` standing in for sanitization.
  Consider branding the type so only the converter can produce it.
- A fallback "for other or future types" that returns the stored config; the
  comment is the finding.
- Writing a sanitized config back to the database, which silently drops the
  stripped fields; re-read the raw row for writes.
- Tests that cover only the mutation response.
