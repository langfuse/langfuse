---
name: agent-setup-maintenance
description: Use when changing Langfuse's shared agent setup under .agents/ - AGENTS.md files, .agents/config.json, shim generation, provider discovery paths, or install-time agent sync.
---

# Agent setup maintenance

- Read [`../../README.md`](../../README.md) for the config and shim model,
  [`../../../scripts/agents/sync-agent-shims.mjs`](../../../scripts/agents/sync-agent-shims.mjs)
  before changing generated outputs or discovery paths, and
  [`../../../scripts/postinstall.sh`](../../../scripts/postinstall.sh) before
  changing install-time sync.
- Install-time logic must skip cleanly when `scripts/` or `.agents/` is
  missing: Docker's Turbo-pruned install runs root `postinstall` before the
  full source tree is copied in.
- Commit a provider-specific file only when the provider needs a fixed
  discovery path or a feature the shared setup cannot express.
- Do not add a skill index to root `AGENTS.md`; skill descriptions handle
  discovery.
- When setup behavior changes, update `.agents/README.md` and
  contributor-facing docs in the same PR.
