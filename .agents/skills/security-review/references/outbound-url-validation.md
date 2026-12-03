# Outbound URL validation (SSRF)

## Threat

Any outbound request to a URL derived from user input (form, public API field,
integration config, image proxy) is an SSRF vector. High-value targets:
cloud metadata (`169.254.169.254`, IMDSv2), internal Postgres, ClickHouse,
Redis, S3/MinIO and queue admin UIs, loopback admin (`127.0.0.1`, Docker API on
2375/2376), the Kubernetes API, and any RFC1918/RFC6598/IPv6 ULA range the pod
can route to. Admin or `integrations:CRUD` scope does not help: assume the
credentialed user is malicious or compromised.

## Helpers

In `packages/shared/src/server/outbound-url/`:

- `parseOutboundUrl` (`parse.ts`): use instead of `new URL(...)` for any
  user-supplied URL; rejects embedded credentials and bad encoding.
- `validateOutboundUrlHost` (`validation.ts`): hostname and IP blocklists plus
  forward DNS against blocked CIDRs (all A/AAAA records and the local
  `getaddrinfo` view, against DNS rebinding).
- `addSecureOutboundConnectionValidation` (`connection.ts`): re-validates the
  TCP peer at connect time.
- `fetchWithSecureRedirects` (`fetch.ts`): validates every `Location` hop and
  strips `Authorization`, `Cookie`, and signing headers cross-origin.

Surface wrappers to reuse: `validateLlmConnectionBaseURL`
(`packages/shared/src/server/llm/baseUrlValidation.ts`), `validateWebhookURL`
(`packages/shared/src/server/webhooks/validation.ts`), and
`validateBlobStorageEndpoint` with `blobStorageEndpointConnectionValidationOptions`
(`packages/shared/src/server/services/blobStorageEndpointValidation.ts`).

## Required: all three layers

1. **Save time:** the mutation, procedure, or public route rejects the write.
2. **Use/connection time:** DNS can change between save and use, and the SDK may
   resolve a different IP; plumb `addSecureOutboundConnectionValidation` (or the
   SDK's hook) into the request.
3. **Redirect time:** plain `fetch()` follows redirects into loopback; use
   `fetchWithSecureRedirects` with the matching validator.

Known-good: LLM base URLs in `web/src/features/llm-api-key/server/llmConnectionService.ts`
(behind the tRPC router and `web/src/pages/api/public/llm-connections/index.ts`);
webhooks via `validateWebhookURL` at save
(`web/src/features/automations/server/webhookHelpers.ts`) and delivery
(`worker/src/queues/webhooks.ts`); blob storage in
`web/src/features/blobstorage-integration/blobstorage-integration-router.ts`
plus `StorageServiceFactory.getInstance({ connectionValidation: blobStorageEndpointConnectionValidationOptions() })`.

## Adding a new outbound URL surface

1. Find every layer where a tenant can supply the URL (form, public API, env
   import).
2. Reuse a wrapper, or add one under `packages/shared/src/server/...` that
   delegates to `validateOutboundUrlHost`.
3. Give the surface its own exemption trio (`*_WHITELISTED_HOST`, `*_IPS`,
   `*_IP_SEGMENTS`, mirroring the webhook, LLM connection, and blob storage
   vars) in `.env*.example` and the package env schema. Never share another
   surface's list.
4. Call the wrapper from every tRPC mutation and public route that writes the
   URL and from the worker/processor that issues the request (connect-time
   validation when the SDK has no host hook).
5. Use `fetchWithSecureRedirects` if the request can redirect.
6. Add the negative tests below.

## Flag in review

- `fetch`/`axios`/`got` on a user URL without a `validate*URL` call or
  connect-time validation.
- A mutation persisting a `host`/`endpoint`/`baseURL`/`webhookUrl` without the
  validator.
- An SDK client (for example `StorageServiceFactory.getInstance({ endpoint })`)
  built from a user URL without `connectionValidation`.
- `new URL(userInput)` instead of `parseOutboundUrl`.
- Following redirects with plain `fetch`.
- Client-only validation in an integration UI.
- Save-time validation without use-time validation, or the reverse.

## Env allowlist behavior

- On Cloud, LLM connections, blob storage, and external media storage ignore
  both the exemption lists and `*_ALLOWED_HOSTS`; webhooks and SSO discovery
  still read theirs. HTTPS is enforced for the LLM base URL and blob storage
  endpoint.
- Self-hosted reads the per-surface exemption trio for LLM connections,
  webhooks, blob storage, external media storage, and SSO discovery. The trio
  only exempts listed targets from the private-address block. A non-empty
  `*_ALLOWED_HOSTS` is a positive list: listed hosts are trusted (private ones
  included) and every other host is rejected; unset or empty keeps
  default-allow.
- `LANGFUSE_WEBHOOK_ALLOWED_HOSTS` applies to webhook saves and delivery only.
  `LANGFUSE_LLM_CONNECTION_ALLOWED_HOSTS` applies to every outbound LLM request,
  including provider default hosts and Langfuse AI. Bedrock keeps the AWS
  transport (VPC endpoints resolve to private IPs); with the list set it checks
  `bedrock-runtime.<region>.<partition>`, or the host of
  `AWS_ENDPOINT_URL_BEDROCK_RUNTIME`/`AWS_ENDPOINT_URL` when set.
- External media S3 virtual-hosted addressing also trusts
  `{bucket}.{allowlisted endpoint host}` for that bucket at connect time. Blob
  storage accepts any bucket-shaped `{bucket}.{listed host}`
  (`allowedBucketHostParents`), so blob integrations share one pooled agent
  policy. Those names still get the private-address block; only exact listed
  hosts skip it.
- `LANGFUSE_OUTBOUND_BLOCKED_IP_SEGMENTS` adds CIDRs to the private-address
  block for checks that already run; per-surface exemptions still win.
- Blob storage endpoint validation is opt-in on self-hosted (a no-op until an
  exemption var or `LANGFUSE_BLOB_STORAGE_ENDPOINT_ALLOWED_HOSTS` is set; see
  the `TODO(next major)` in `blobStorageEndpointValidation.ts`). New surfaces
  must not rely on it; write a wrapper that defaults to strict.

## Negative tests (required)

Server-side tests asserting each fails: loopback (`http://127.0.0.1`,
`http://[::1]`), cloud metadata (`http://169.254.169.254`), an RFC1918 literal
(`http://10.0.0.1`), a hostname resolving to a private IP, embedded credentials
(`http://user:pass@host`), `http://` on Cloud, and an empty allowlist admitting
no internal targets on self-hosted. Pattern:
`worker/src/__tests__/llm-base-url-validation.test.ts` and the tests next to
the wrappers.
