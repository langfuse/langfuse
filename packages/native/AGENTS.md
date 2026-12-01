# Agent guidelines for `packages/native`

- Building needs rustup; the first `cargo` call installs the toolchain pinned in `rust-toolchain.toml`.
- `napi build` generates `index.js` and `index.d.ts`; regenerate and commit both whenever `src/lib.rs` exports change.
- Native code reports through the `metrics` and `tracing` facades in `src/telemetry.rs`; never return values for Node to record. Exception: the Topics fit runs in a killable Node child without telemetry and prints `topics-step` progress lines on stderr for the worker to record; they survive a kill at the fit deadline.
- The worker calls `initTelemetry()` once in `worker/src/initialize.ts`; keep `@langfuse/native` call sites few.
- Keep finite Rust commands behind `rust:*` scripts so pnpm's shared `langfuse-rust` concurrency group (`pnpm-workspace.yaml`) also covers builds Turbo launches.
- Keep `PreparedEvent` column definitions in `src/native_schema.rs` and JS handles off worker threads.
- Worker tests that load the addon (`nativeHello`) need it built: `pnpm turbo run test --filter=worker` builds it first, a direct vitest run does not.
- Topics numerical changes: run `pnpm --filter @langfuse/native run test topics` and `pnpm --filter worker run test features/topics`; compare grouping and final classifier assignments, not raw 2D coordinates.
- Build-pipeline changes: `docker build -f worker/Dockerfile .` and check `/api/health` on it.
