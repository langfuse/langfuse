---
globs: ["**/*"]
applies_when: A module moves or exposes symbols defined in another module.
---

## Rule

Generally avoid new re-exports. When moving a module, update callers to import directly from its new location. If a temporary compatibility re-export is needed, link to the follow-up issue that tracks its removal.

## Example

After `parseFilter` moves, change callers from `import { parseFilter } from "./filters"` to `import { parseFilter } from "./filter-parser"`. Remove the old module if its only remaining line would be `export { parseFilter } from "./filter-parser"`.

## When this does not apply

Link a removal issue for temporary compatibility exports.
