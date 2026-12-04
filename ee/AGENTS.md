# Agent Guidelines for `ee`

- Enterprise Edition package consumed by `web`.
- EE logic needed by both `web` and `worker` lives in `../packages/shared/src/server/ee/*` (under the Enterprise License); `worker` does not depend on `@langfuse/ee`.
- Keep EE-only concerns isolated from OSS code paths.
