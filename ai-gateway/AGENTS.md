# Agent Guidelines for `ai-gateway`

## Lints

- Lint policy lives in `Cargo.toml` (`[lints]`) and `clippy.toml`; verify with
  `pnpm --filter ai-gateway run lint`.
- CI runs clippy and tests with `--features fips` hourly on `main` and on release
  tags, not on PRs. When touching `fips`-gated code, run both locally:
  `cargo clippy --locked --all-targets --features fips -- -D warnings` and
  `cargo test --locked --features fips`.
- Suppress a lint only with `#[expect(lint, reason = "...")]` on the narrowest
  item. `#[allow]` is denied.
- Production code must not panic: no `unwrap`, `expect`, `panic!`, `todo!`, or
  `print!`/`eprintln!`. Recover poisoned locks with
  `PoisonError::into_inner`; tests are exempt.
- Default to `pub(crate)` inside private modules; `unreachable_pub` warns.

## Method naming

- Getters stay nouns or `is_` / `has_`: `id()`, `attribution()`, `is_ready()`.
- Constructors use `new`, `from_*`, `with_*`, or `for_*`.
- Command methods that mutate, parse, extract, or drive a lifecycle use a
  verb-object name: `record_response`, `push_bytes`, `capture_request`,
  `apply_baggage`, `parse_claude_code`.
- Do not name a mutating method after the payload it consumes (`response`,
  `bytes`, `event`, `item`).

## Billing

- Providers bill a forwarded request even when the client disconnects, so every forwarded request must end in a recorded charge or an explicit `gateway.spend.uncharged` reason, never a silent $0.

## Performance

- Keep request memory usage at ~1x the body size: prefer zero-copy `Bytes::slice` and borrowed `&RawValue` views over duplicating or materializing full request payloads.
- Keep hot-path CPU overhead minimal: avoid unnecessary parsing, cloning, or allocations on async workers, and offload heavy body work to `CpuWork`.

## MCP upstream credential errors

- Choose how to surface missing or upstream-rejected MCP credentials per request based on how the client authenticated to the gateway.
- For static gateway key clients, never return HTTP `401`/`403` for upstream credential failures (reserve `401` + `WWW-Authenticate` for invalid Langfuse gateway keys); return HTTP `200` MCP responses with the setup link (`server/discover` returns a non-cached `DiscoverResult`, `tools/call` returns `CallToolResult(isError: true)`, and list/prompt/resource calls return JSON-RPC `-32603` with `setupUrl`).
- Once gateway-side OAuth exists, OAuth-authenticated clients may receive HTTP `401` + `WWW-Authenticate` pointing at the gateway OAuth flow so its consent step can collect the missing upstream credential, while mid-session upstream failures continue to return HTTP `200` `CallToolResult(isError: true)` (or URL-mode elicitation once client support settles).
