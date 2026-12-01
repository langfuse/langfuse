---
name: react-component-cleaner
description: Use when the user explicitly asks to clean up a React component, and only then; runs a non-breaking, commit-per-step cleanup with the sweepy CLI.
---

The cleanup must be non-breaking and auditable. Make only the edits this skill
lists; ask the user before any one-off edit or when an instruction is unclear.
Fix formatting and lint issues only with the fix variants of the commands,
never by hand.

1. Audit the component (not its callsites yet) against
   [react-component-guidelines](../react-component-guidelines/SKILL.md).
2. Install the `sweepy` CLI unless available: v0.1.0, pinned to commit
   [`e58b55c0fb94364c12798ed16e632a5931b4eaa1`](https://github.com/bezbac/sweepy/tree/e58b55c0fb94364c12798ed16e632a5931b4eaa1),
   following only that commit's install instructions. Pass `--yes` to run it
   non-interactively and `--dry-run` to preview changes.
3. `cp` the [component cleanup todolist](./references/component-cleanup-todolist.md)
   into an uncommitted TODO file (no manual edits) and work through it in
   order, marking finished items with ✅.
