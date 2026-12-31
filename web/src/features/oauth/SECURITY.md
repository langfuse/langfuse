# OAuth server threat model

What the OAuth authorization server protects, who it defends against, and the
rules every change must keep. It covers `web/src/features/oauth/**`,
`web/src/pages/api/oauth/**`, the bearer-token checks of MCP
(`web/src/pages/api/public/mcp/`) and the AI gateway
(`web/src/features/ai-gateway/server/{auth,resolve}/`), and the `oauth_*`
tables.

## What we protect

- Customer data in an organization's projects: traces, prompts, datasets,
  scores.
- Acting as the user: write scopes change prompts, datasets and production
  labels.
- The AI gateway: the organization's model budget and provider keys.
- Credentials: access and refresh tokens, authorization codes, the user's
  Langfuse session.

## Who we defend against

| Attacker                          | Wants                                            | Main defenses                                                        |
| --------------------------------- | ------------------------------------------------ | -------------------------------------------------------------------- |
| A malicious client publisher      | A user's tokens, by posing as a known app        | Exact callback match; host and verification shown at consent         |
| A malicious website               | A signed-in user's approval                      | Same-origin JSON consent; no framing; no auto-approval               |
| Someone with a leaked token       | Lasting access                                   | 1 h access tokens; refresh rotation; reuse ends the connection       |
| A member of another organization  | Data outside their organization                  | Every token bound to one membership; roles checked per request       |
| Someone using Langfuse as a proxy | Internal network access through `client_id` URLs | Hardened document fetch                                              |
| Automated abuse                   | Guessing, floods                                 | 256-bit tokens; per-IP edge limits on Langfuse Cloud; bounded inputs |
| Prompt injection in trace content | An agent misusing write access                   | Read-only by default at consent; the user's role still applies       |

## Invariants

Every change keeps these. Each has tests in `web/src/__tests__/server/oauth/`:
`attacks` has one test per control, `lifecycle` the lifetimes,
`authorization-matrix` roles and scopes. Breaking one needs a decision, not a
workaround.

1. A callback must match a registered redirect URI exactly; only loopback
   ports may vary (RFC 8252). Errors are shown, never redirected to an
   unchecked URI.
2. Every authorization uses PKCE with S256. Clients are public: no client
   secrets, no implicit or password grants.
3. A token works for one API, its resource: MCP tokens fail at the gateway
   and the reverse. Tokens are never forwarded to other services or model
   providers.
4. A token can do what the user's current role and the granted scopes both
   allow, in the organization the user picked. This is checked on every
   request; the gateway caches at most 60 s and re-checks the token on each
   hit. Disconnecting, leaving the organization, or deleting the user or the
   organization ends access at once.
5. Every new connection needs an explicit user action. The consent decision
   is accepted only as same-origin JSON, and the page can't be framed. Granted
   scopes are a subset of the requested scopes, which are a subset of the
   client's allowed scopes; nothing in the decision can widen them.
6. Only SHA-256 hashes of tokens and codes are stored. Token values, codes,
   PKCE verifiers, `Authorization` headers and token request bodies never
   reach logs, spans, audit entries or error messages; log the grant or client
   id instead.
7. A code works once, and its replay ends the connection. Refresh tokens
   rotate; reuse more than 30 s after rotation ends the connection.
8. Access tokens live 1 h, codes 2 min, consent 10 min, refresh tokens 30 days
   and connections 90 days, which refreshing never extends. Lifetimes change
   only in `TTL_SECONDS`.
9. Client metadata documents are fetched over HTTPS from public addresses
   only, checked as the name resolves, without following redirects, within
   size and time limits. No other URL a document names is fetched.
10. URLs and cookies come from the configured issuer, never from `Host` or
    `X-Forwarded-*` headers.
11. Client-supplied text (names, hosts) is escaped and kept out of session
    replay. The consent page loads no third-party content, is not cached, and
    sends no referrer beyond its origin.
12. With the feature flag off, no token is issued or accepted.

## What we accept

So that changes are not more conservative than needed:

- Clients with loopback callbacks (Claude Code, Codex, CLIs) can't be
  verified: any program on the device can receive the code. The consent page
  labels them unverified and local, and the user decides.
- Any member can connect a client to their organization, within their own
  role. Admin approval per client does not exist yet.
- Within 30 s of a rotation, a refresh token can be reused any number of
  times without being treated as theft, so clients that refresh in parallel
  stay connected; each reuse starts another token chain.
- A signed-in Langfuse session can approve a client, as it can create an API
  key.
- Denial of service beyond per-IP edge limits; callers behind one address
  share a limit.
- oidc-provider is trusted for protocol correctness. Keep it pinned and apply
  its security releases.

## Before changing OAuth code

Answer these in the pull request:

- Does it add an endpoint, grant type, response type, scope or stored
  credential? Update this file and add an attack test.
- Does it read a URL, header or document a client controls? Treat it as
  untrusted (invariants 9–11).
- Does it log, trace or audit request data? No credential may appear
  (invariant 6).
- Does it cache an authorization? Revocation must still apply (invariant 4).
- Would it still hold if tokens came from another issuer? Langfuse Cloud may
  move issuing to another provider; invariants 3, 4 and 6 are enforced where
  tokens are checked and must hold for any issuer.
