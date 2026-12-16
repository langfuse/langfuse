---
area: Architecture
globs: ["**/*"]
applies_when: A function mixes orchestration with implementation details or contains dense branches.
---

## Rule

One responsibility and abstraction level per function. The main export reads as a linear sequence of named calls. Extract dense branches, even if that adds lines.

## Guidance

A trace importer parses lines, validates fields and writes rows in one loop. Make the entry point read `const traces = parseTraces(source);`, `validateTraces(traces);`, then `return saveBatch(traces);`. Keep field checks inside `validateTraces` so even a malformed final row is caught before the first write.

## When this does not apply

Short guards can stay inline. Short callbacks that express a single action at the surrounding abstraction level do not require extraction. See [JSX handlers](inline-jsx-callbacks.md).
