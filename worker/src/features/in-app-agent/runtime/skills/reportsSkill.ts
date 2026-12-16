export type InternalSkill = {
  readonly name: string;
  readonly files: Readonly<Record<string, string>>;
  readonly isAvailable: (tools: Record<string, unknown>) => boolean;
};

export const INTERNAL_REPORTS_SKILL: InternalSkill = {
  name: "reports",
  isAvailable: (tools) => Object.hasOwn(tools, "langfuse_patchReportDraft"),
  files: {
    "SKILL.md": `---
name: reports
description: Author, edit, and validate Langfuse reports with the report tools. Use whenever creating, updating, structuring, or debugging a report, its documents, layouts, charts, or evidence tables.
---

# Langfuse reports

Use this guide when creating, editing, or reviewing reports with \`getReport\`, \`getReportDocument\`, \`patchReportDraft\`, and \`validateReport\`.

## Core authoring rules

1. **Use small, incremental patches.** Never try to generate an entire multi-section or multi-document report in one \`patchReportDraft\` call. Create the report shell first (title, layout, and initial document skeletons or first section), then add or refine content in small, focused \`patchReportDraft\` calls — for example, one document or a small batch of blocks per call — passing the returned \`revision\` as \`baseRevision\` on the next patch.
2. **Never mention historical, deleted, or hidden pages.** Readers only see the documents currently listed in the layout. Write every document as a self-contained view of the current report state — never reference earlier drafts, deleted or hidden documents, or editing provenance (for example, do not write \`14 traces (split from "Unverified causes")\` or mention a page that was merged, renamed, or removed). Whenever you split, merge, rename, or delete a document, patch all remaining documents so every cross-reference, count, and label matches only the documents currently visible in the layout.
3. **Clean up hidden documents and validate before finishing.** \`validateReport\` fails if any stored document is not reachable in the current layout. Delete unused or scratch documents (or add them to \`layout.documentIds\`) and run \`validateReport\` after your final patch.

## Workflow

### Creating a report

1. Call \`patchReportDraft\` with \`title\`, \`layout\`, and the initial \`documents\` (each new document requires \`op: "upsert"\`, \`documentId\`, and \`title\`).
   - Use \`{ kind: "default" }\` for a single-page report with \`documentId: "main"\`.
   - Use \`{ kind: "inbox", documentIds: [...] }\` for a multi-document report with a sidebar.
2. Use the returned \`reportId\` and \`revision\` to populate documents incrementally in subsequent \`patchReportDraft\` calls.
3. Run \`validateReport\` once all patches are complete, then link the user to the \`url\` returned by \`patchReportDraft\` verbatim.

### Editing an existing report

1. Call \`getReport\` first to inspect the latest \`revision\`, \`layout\`, and all stored document IDs (including hidden documents).
2. Read only the slices you need with \`getReportDocument\`:
   - Pass \`blockId\` to fetch one block (including blocks nested inside a \`row@1\`).
   - Pass \`startLine\`/\`endLine\` (inclusive 1-based) or \`afterBlockId\`/\`beforeBlockId\` (exclusive top-level bounds) to read a range; page using \`nextStartLine\` with the same \`revision\` and \`endLine\`.
   - Pass \`propertiesOnly: true\` to inspect document properties without blocks.
3. Apply focused edits with \`patchReportDraft\`, passing \`reportId\` and the latest \`revision\` as \`baseRevision\`.
   - Report titles cannot be changed after creation; omit \`title\` on edits.
   - If a patch fails with a revision conflict, reload with \`getReport\` before retrying.
4. Run \`validateReport\` after your final edit.

## Layouts and properties

- **Replacing \`layout\`:** Supplying \`layout\` in \`patchReportDraft\` replaces the entire layout object. Include every field you want to keep (\`kind\`, \`documentIds\`, \`propertySchema\`, \`propertyDisplay\`). Omit \`layout\` when only editing document blocks.
- **Deleting visible documents:** If you delete a document listed in \`layout.documentIds\`, remove its ID from \`layout.documentIds\` in the same patch; otherwise the patch is rejected for referencing a missing document.
- **\`default\` layout:** Displays only \`documentId: "main"\`. Cannot specify \`documentIds\` or \`propertyDisplay\`.
- **\`inbox\` layout:** Displays \`layout.documentIds\` in order.
  - \`propertySchema\`: optional map of property key to rule (\`string\`, \`boolean\`, \`number\` with optional \`min\`/\`max\`, or \`enum\` with \`values\`; optional \`required\`). When set, undeclared document properties are rejected.
  - \`propertyDisplay\`: optional array of \`{ key, label, inboxAlign?: "start" | "end", options?: [{ value, tone }] }\` where \`tone\` is \`"neutral" | "info" | "success" | "warning" | "danger"\`.

## Blocks

Every block needs a unique \`id\` matching \`/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/\` within its document. Upserting an existing top-level \`id\` replaces that block in place; upserting a new \`id\` appends it. Delete top-level blocks with \`{ op: "delete", blockId }\`. To edit a block nested inside a \`row@1\`, replace the top-level \`row@1\` block.

- **\`text@1\`**: \`props: {}\` and \`content\` as an array of ProseMirror block nodes: \`paragraph\`, \`heading\` (\`attrs: { level: 1..6 }\`), \`bullet_list\`, \`ordered_list\` (optional \`attrs: { order }\`), \`blockquote\`, \`code_block\`, \`horizontal_rule\`. Each \`list_item\` must start with a \`paragraph\`. Inline nodes are \`text\` (non-empty \`text\`, optional \`marks\`: \`bold\`, \`strong\`, \`em\`, \`code\`, or \`link\` with \`http:\`/\`https:\` \`attrs.href\`) and \`hard_break\`. Avoid \`image\` nodes — the report reader does not render them.
- **\`chart@1\`**: \`props: { config, timeRange: { fromTimestamp, toTimestamp } }\`. Use ISO-8601 timestamps with timezone offsets (\`fromTimestamp < toTimestamp\`). When \`getDashboardWidgetGuide\` is available, read it first and follow its \`multiQuery\` config contract.
- **\`table@1\`**:
  - Static: \`props: { columns: string[], rows: [{ id, cells: (string | number)[] }] }\` with unique row IDs and \`cells.length === columns.length\`.
  - Live: \`props: { source: { kind: "query", query: { schema: "observations@1", lookbackHours: 1..336, limit: 1..100, name?, filters? } }, columns: [{ field, label }] }\` where \`field\` is one of \`id\`, \`traceId\`, \`name\`, \`type\`, \`level\`, \`startTime\`.
- **\`row@1\`**: \`props: { children: ReportBlock[] }\` for side-by-side blocks.
`,
  },
};
