# Agent guidelines for `ee`

- No package depends on `@langfuse/ee`. EE code that web or worker runs lives in `web/src/ee/`, `worker/src/ee/`, or, when both need it, `packages/shared/src/server/ee/`; all are under the Enterprise License (root `LICENSE`).
- Keep EE-only concerns out of OSS code paths.
