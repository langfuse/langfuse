# Agent Guidelines for `packages/native`

## Purpose

- Rust native addon (napi-rs) loaded by the worker as `@langfuse/native`.
  Exports telemetry, the startup probe, the prepared-event Native codec, and
  Topics clustering. Topics runs in a Node child so its synchronous fit can be
  killed at the deadline. See `README.md` for build and deployment layout.

## Maintenance Contract

- `napi build` generates `index.js` and `index.d.ts`. Never hand-edit these files. Regenerate and commit both whenever `src/lib.rs` exports change. The package exposes those types through `public.d.ts`, which marks the Rust-owned `PreparedEvent` constructor private.
- Building the worker needs the pinned Rust toolchain: CI runners get it from
  rustup auto-install on first `cargo` use; `worker/Dockerfile` installs the
  same version from the checksum-pinned standalone installer on UBI9. Bump
  `rust-toolchain.toml` together with that version and both per-arch sha256
  values (`https://static.rust-lang.org/dist/rust-<version>-<triple>.tar.gz.sha256`).
  The pin starts equal to `ai-gateway/rust-toolchain.toml` but the files are
  deliberately separate.
- Native code reports through the `metrics` and `tracing` facades set up in
  `src/telemetry.rs`; never return values for Node to record. Configuration
  mirrors dd-trace and the winston logger (`DD_*`, `LANGFUSE_LOG_*`).
  Exception: the Topics fit runs in a killable child without telemetry, so it
  prints `topics-step` progress lines on stderr for the worker to record; they
  survive a kill at the fit deadline.
- The worker calls `initTelemetry()` once in `worker/src/initialize.ts` and
  imports functions from `@langfuse/native` directly; keep call sites few.
- Keep finite Rust commands behind the package's `rust:*` scripts so pnpm's
  shared `langfuse-rust` concurrency group also covers builds launched by Turbo.
- `PreparedEvent` retains finalized Rust rows behind opaque JS handles. `encodeClickhouseEvents()` asynchronously encodes batches of those handles. Omit `event_bytes` from Native blocks so ClickHouse computes the payload-size DEFAULT. Keep column definitions in `src/native_schema.rs` and JS handles off worker threads.

## Verification

- `pnpm --filter @langfuse/native run lint` (rustfmt + clippy with
  `-D warnings`).
- `pnpm --filter @langfuse/native run build`, then
  `pnpm --filter worker run typecheck` and
  `pnpm --filter worker run test nativeHello`. The test loads the compiled
  addon; `pnpm turbo run test --filter=worker` builds it first, a direct
  vitest run does not.
- For Topics numerical changes, run `pnpm --filter @langfuse/native run test topics` and `pnpm --filter worker run test features/topics` from the repository root. Compare grouping and final classifier assignments, not raw 2D coordinates, when changing the numerical backend.
- When touching the build pipeline, build the worker image:
  `docker build -f worker/Dockerfile .` and check `/api/health` on it.
