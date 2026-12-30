# OAuth

- Read `SECURITY.md`, the OAuth server's threat model, before changing this
  feature or the token checks it names.
- Keep it current: a change that adds an endpoint, grant type, scope, outbound
  request or stored credential updates it in the same pull request.

## Observability

Metric tags stay bounded: `client` is a known client's host, the built-in
client's ID, or `other`.

| Signal                                                        | What it shows                                                                                            |
| ------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `langfuse.oauth.token` `{grant_type, outcome, error, client}` | Code exchanges and refreshes, issued or refused                                                          |
| `langfuse.oauth.client_metadata_fetch` `{outcome, client}`    | Fetches of client metadata documents                                                                     |
| `langfuse.oauth.grant.revoked` `{reason}`                     | Ended connections: `user`, `client`, `refresh_reuse`, `code_reuse`, `membership_removed`, `user_deleted` |
| `langfuse.oauth.refresh_token.reused_within_leeway`           | Refresh tokens used again within the leeway                                                              |
| Log `OAuth grant refused` (info)                              | Why a token request failed, with client, grant and user IDs                                              |
| Log `OAuth connection revoked for a reused credential` (warn) | A possibly stolen code or refresh token                                                                  |
| Audit `oauthGrant` `delete`, `after.reason`                   | Who ended a connection and why                                                                           |
