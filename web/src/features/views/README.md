# Views

A view is a saved, routed set of pages built from a curated list of parts. Users combine the parts and route between pages freely. They cannot add new queries, code, or endpoints. Every row in the `views` table holds one JSON definition, validated by `definition/schema.ts` on read and on write.

## Definition

- **Pages** have a `slug` (the URL path), an optional `param` (for example `agent` or `traceId`), an optional filter bar, and one or more **tabs**.
- **Requests** are the only way a page reads data. Each one maps to an existing tRPC procedure:
  - `metrics` → `dashboard.executeQuery` (the dashboard query engine; curated measures and dimensions in `catalog.ts`)
  - `observations` → `events.all`
  - `trace` → `events.byTraceId`
- **Transforms** reshape request results in the browser: `join`, `compute` (a small formula grammar in `data/formula.ts`), and `top`. A transform reads only earlier nodes, so the data graph has no cycles.
- **Blocks** sit on a dashboard grid in a tab: chart (the dashboard widget chart), cards, table, markdown, events table (the product observations table), and trace (the product trace view).
- **Links** on cards and table rows open another page, either in place or as a pop-up, and pass one cell as that page's parameter.

Templates (`{{agent}}`) only fill string values from the page parameter.

## Security

- The project always comes from the route. The schema is strict, so a definition that names a `projectId` (or any unknown key) is rejected; `data/requests.clienttest.ts` covers this.
- Requests run through the existing procedures, with their existing RBAC and project scoping.
- `server/viewsRouter.ts` is project-scoped CRUD plus `setHome`/`home`. Reads use `dashboards:read`; writes use `dashboards:CUD`. Definitions are size-limited (`VIEW_LIMITS`).

## Editing

`?mode=edit` opens the editor. **Layout** edits the grid. **Page settings** opens a separate sidebar for the path, parameter, filter bar, and tabs. Widgets, API requests, and transforms open in dialogs. **Apply changes** updates the view draft; **Cancel** discards that dialog's edits. **Save changes** saves the entire view.

**Data map** shows three lanes: API requests, transforms, and widgets, with the connections between them. Open a widget and choose its **Data source** to connect it to a request or transform. **New API request** inside the widget dialog creates a request and connects that widget automatically. Requests show their exact procedure call and result rows. Drafts may contain disconnected widgets so authors can connect them one at a time; the final save validates the entire view.

A view can be set as the project home; `/project/<id>` then renders it.

## Local setup

1. Start the stack (`bash scripts/agents/start-cursor-cloud.sh` in Cursor Cloud, or `pnpm run dev` locally).
2. Seed the demo project:

```bash
pnpm run seed -- views-agents-demo
```

This writes 14 days of v4 events for six agents. Sign in as `demo@langfuse.com` / `password` and open `http://localhost:3000/project/7a88fb47-b4e2-43b8-a06c-a5ce950dc53a/views`.

3. Choose **New view**, select the **Agents** template, and create the view. The first page lists agents; an agent page has an overview tab and a runs tab; a run opens as a pop-up with the trace view.

## Layout

- `definition/` — schema, reference checks, templates.
- `data/` — request building, transforms, formulas, page data hook.
- `blocks/` — the block library.
- `page/` — renderer, grid, tabs, routing, pop-ups.
- `editor/` — editor, data map, inspector.
- `components/` — list, view screen, project home.

## Known limits

- Agent summaries omit cost: cost is on generations, which do not carry the agent name. An agent-level cost needs a trace-level join. Run tables can still show the cost recorded directly on each observation.
- The browser back button does not close an open pop-up. A pop-up link inside a pop-up opens that page full-size instead of stacking.
- Drilldowns from a view set as Home can update the URL while leaving the previous page rendered until reload. Regular view routes update correctly.
- `METRIC_FIELDS` in `catalog.ts` is a hand-picked subset of the dashboard query registry. Extending it widens what a view can query, so treat it as a reviewed list.
- At most one view per project is Home (partial unique index). When set, `/project/<id>` renders the view instead of the Home dashboard.

## Extending

- New request kind: add it to `requestSchema` in `definition/schema.ts`, map it to an existing procedure in `data/requests.ts` (`buildRequestCall`) and `data/useViewData.ts`, and describe it in `REQUEST_CATALOG`. The project must come from `RequestContext`, never from the definition.
- New block: add the schema in `definition/schema.ts`, an entry in `BLOCK_CATALOG`, a component in `blocks/`, a case in `blocks/BlockView.tsx`, and a default in `editor/editDefinition.ts` (`newBlock`).
- New transform: schema, `data/transforms.ts`, `TRANSFORM_CATALOG`, and an inspector section in `editor/Inspector.tsx`.
