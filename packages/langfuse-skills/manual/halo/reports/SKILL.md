---
name: reports
description: Author, edit, and validate Langfuse reports (`getReport`, `getReportDocument`, `patchReportDraft`, `validateReport`).
---

# Langfuse reports

## Rules

- **Patch incrementally:** Never generate a full report in one call. Create the shell (title, layout, initial skeletons), then populate in small `patchReportDraft` calls (one doc or a few blocks each), passing each returned `revision` as `baseRevision`.
- **Current state only:** Readers see only docs in the layout. Never mention deleted, hidden, renamed, or historical pages, earlier drafts, or editing provenance (no `"split from ..."`, `"merged from ..."`). After splitting, merging, renaming, or deleting a doc, update references, counts, and labels in remaining docs.
- **Clean up & validate:** Delete unreachable (hidden) docs or add them to `layout.documentIds`, and run `validateReport` after the final patch. Review and resolve any returned warnings (such as text-heavy or overly wide tables) before finishing.
- **Keep the final message concise:** The chat UI automatically renders a link card for the report, so do not repeat the report URL as a standalone link. Keep your final reply brief — give a short summary without restating content already visible in the report.

## Workflow

- **Create:** `patchReportDraft` (`title`, `layout`, initial `documents` with `op: "upsert"`, `documentId`, `title`) -> patch incrementally using returned `reportId`/`revision` -> `validateReport`.
- **Edit:** `getReport` (latest `revision`, `layout`, stored/hidden doc IDs) -> `getReportDocument` (`blockId`, `startLine`/`endLine`, `afterBlockId`/`beforeBlockId`, or `propertiesOnly: true`; page via `nextStartLine` with same `revision`/`endLine`) -> `patchReportDraft` (`reportId`, `baseRevision`; omit immutable `title`; reload on revision conflict) -> `validateReport`.

## Layouts

`layout` controls UI mode, visible docs/order, and document `properties`.

- **`default`:** Single centered doc (`documentId: "main"`), no sidebar/badges. Shape: `{ kind: "default", propertySchema? }`.
- **`inbox`:** Sortable sidebar (`documentIds`, opens first) + reader pane for multi-item lists/triage. Shape: `{ kind: "inbox", documentIds, propertySchema?, propertyDisplay? }`.
- **`propertySchema`** (max 32 keys, both kinds): `string`, `boolean`, `number` (`min`/`max`), or `enum` (unique `values`), optional `required: true`. Undeclared keys are rejected.
- **`propertyDisplay`** (max 16 unique keys, `inbox` only): ordered entries `{ key, label, inboxAlign?, options? }` (`key` and `label` required; `inboxAlign: "start" | "end"` where `"end"` right-aligns compact fields; `options: [{ value, tone }]` with `neutral | info | success | warning | danger`). Sorts by displayed fields or report order; if omitted, all properties show as plain pills.
- **Updates:** Passing `layout` replaces it completely (include all kept fields; omit when editing only docs). Keep `documentIds` in sync with existing/upserted/deleted docs in the same patch. Reorder via `documentIds`; when switching to `default`, ensure `"main"` exists and delete unreachable docs.

## Blocks

Unique `id` per doc (`/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/`). Upsert replaces existing top-level `id` or appends; delete via `{ op: "delete", blockId }`. Replace the parent `row@1` to edit nested blocks.

- **`text@1`:** `props: {}`, ProseMirror `content`: `paragraph`, `heading` (`level: 1..6`), `bullet_list`, `ordered_list` (`order?`), `blockquote`, `code_block`, `horizontal_rule` (`list_item` starts with `paragraph`). Inline: non-empty `text` (marks: `bold`, `strong`, `em`, `code`, `link` with `http:`/`https:` `attrs.href`), `hard_break`. No `image` nodes.
- **`chart@1`:** `props: { config, timeRange: { fromTimestamp, toTimestamp } }` (ISO-8601 with offset, `from < to`). Check `getDashboardWidgetGuide` first if available (`multiQuery` contract).
- **`table@1`:** Static `{ columns: string[], rows: [{ id, cells: (string | number)[] }] }` (`cells.length === columns.length`); or live `{ source: { kind: "query", query: { schema: "observations@1", lookbackHours: 1..336, limit: 1..100, name?, filters? } }, columns: [{ field, label }] }` (`field`: `id | traceId | name | type | level | startTime`). The report reading column is `~840px` wide (`max-w-4xl` minus padding; `~415px` per slot inside `row@1`), so budget table width accordingly: keep static tables to **≤ 5 columns** (**≤ 3** inside `row@1`) and drop low-value or redundant columns (like raw IDs, timestamps, or secondary breakdowns) rather than crowding the table. Use brief phrases, metrics, counts, or statuses per cell and avoid multi-sentence or parallel prose columns (such as full causes and fixes side by side); when items need detailed narrative, pair a compact summary table with `text@1` sections/bullet lists or use an `inbox` layout.
- **`cta@1`:** Dedicated full-width action banner (top-level only; disallowed inside `row@1`). `props: { title, description?, action }` where `action` is `{ kind: "halo", label?, prompt }` (prefills Halo's composer so the user can review before sending — use for tasks Halo can execute in Langfuse like editing prompts/skills or creating evaluators) or `{ kind: "coding_agent", prompt }` (renders Open in agent + Copy prompt + collapsible preview — use for codebase changes). Keep `description` optional and concise (a single short phrase; omit filler like "Hand this prompt to your coding agent to..."). Make `coding_agent` prompts self-contained (problem, relevant trace/prompt IDs, desired fix) and concise (~400–900 chars when possible so terminal deep links fit); do not hardcode report URLs because the reader appends report provenance automatically.
- **`row@1`:** `props: { children: ReportBlock[] }` for side-by-side blocks.
