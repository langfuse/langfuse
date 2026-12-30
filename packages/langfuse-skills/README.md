# Embedded Langfuse skills

`@repo/langfuse-skills` bundles upstream skills from `langfuse/skills` together with repo-maintained Halo skills into a single checked-in catalog:

- `LANGFUSE_SKILLS`: original upstream skills for MCP clients (unchanged by manual Halo skills).
- `LANGFUSE_HALO_SKILLS`: Halo-specific skills (`langfuse` with its dedicated Halo entrypoint + upstream references, plus standalone Halo skills such as `reports`).

## Directory layout (manual vs. generated)

| Path | Ownership | Notes |
| --- | --- | --- |
| `manual/halo/langfuse/SKILL.md` | **Manual** (edit here) | Dedicated Halo entrypoint for `langfuse`. Merged with upstream `references/` and a generated table of contents. |
| `manual/halo/<name>/` | **Manual** (edit here) | Standalone Halo-only skills (e.g. `manual/halo/reports/SKILL.md`) bundled into `LANGFUSE_HALO_SKILLS` only. |
| `scripts/sync-skills.mjs` | **Manual** (edit here) | Syncs upstream `langfuse/skills` and compiles `manual/halo/` into the generated bundle. |
| `src/index.js`, `src/index.d.ts` | **Manual** (edit here) | Package entrypoint and TypeScript declarations. |
| `src/generated/skills.js` | **Generated** (do not edit) | Checked-in output of `sync-skills.mjs`. |

Maintain shared references and original MCP entrypoints in `langfuse/skills`. The generator replaces the upstream `langfuse/SKILL.md` with `manual/halo/langfuse/SKILL.md`, appends a Markdown references table of contents, and includes every other directory under `manual/halo/` as a standalone Halo skill in `LANGFUSE_HALO_SKILLS`.

## Regenerating the bundle

```sh
pnpm --filter @repo/langfuse-skills run sync
pnpm --filter @repo/langfuse-skills run sync:check
```

Both commands default to upstream `main`. When updating only files under `manual/halo/`, pin `LANGFUSE_SKILLS_REF` to the commit recorded at the top of `src/generated/skills.js` so upstream drift is not mixed in:

```sh
LANGFUSE_SKILLS_REF=<commit-from-generated-skills-js> pnpm --filter @repo/langfuse-skills run sync
LANGFUSE_SKILLS_REF=<commit-from-generated-skills-js> pnpm --filter @repo/langfuse-skills run sync:check
```

The worker and local assistant seeder consume `LANGFUSE_HALO_SKILLS`. Hosted publishing is managed in `langfuse/skills`; generation here does not upload or change hosted skills. Tagged hosted versions retain precedence over the bundled fallback.
