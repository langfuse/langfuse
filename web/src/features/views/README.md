# Views

A view is a saved JSON document of routed pages composed from curated requests,
transforms and widgets. The renderer and visual editor consume the same document.
There is no generated application code or arbitrary endpoint execution.

## Protocol

`definition/schema.ts` validates version 3 documents on read and write. Unknown
keys, cross-project overrides, unknown references and transform cycles are rejected.
The project is supplied by the route, never by the document. Version 2 documents
are upgraded on read; their implicit page filter bar is removed. Add a filter
widget and explicit connections to opt into filtering.

- A page has an ID, URL `slug`, optional named parameter, requests, ordered
  transforms and tabs of widgets.
- Requests output rows: `metrics` uses `dashboard.executeQuery`, `observations`
  uses `events.all`, and `trace` uses `events.byTraceId` plus bounded batch IO.
  `resource` selects a project API from `data/resources.ts`: datasets and items,
  dataset runs and experiments, prompts and versions, skills and versions,
  sessions, scores, users, models, score configurations, annotation queues,
  dashboards, widgets and evaluators. `resourceId` accepts a page parameter for
  detail reads. Each adapter declares its date/filter capabilities and projects
  a bounded set of fields. `sample` selects a named synthetic dataset without a
  network call.
- Transforms output rows: `join` combines tables on a key; `compute` evaluates
  bounded arithmetic, sorts and limits rows. A transform reads requests or
  earlier transforms, so cycles are impossible.
- Charts, cards, tables and Markdown reference a row source through `input`.
  Markdown's input is optional. Its template uses `{{row.column}}` and
  `{{rows.length}}`; `renderRows: "each"` repeats it for every result row.
  Values are inserted as text after Markdown parsing, including in code blocks.
  Result values cannot create links, images, HTML or prompt references.
- A `filter` widget outputs filters. Only a request or observations-table widget
  with `filterSource: "<widget-id>"` consumes that output. Disconnected controls
  affect nothing. One filter can feed several requests; each request has one
  filter input. Unsupported filters produce an error rather than being dropped.
- Cards and tables have optional `link: {page, param, open}`. `param` names the
  clicked row column passed into the destination page; `open` is `navigate` or
  `popup`. Request filter values and trace IDs may use `{{pageParameter}}`.
- `layout` describes each widget's dashboard position. Optional `patchLayout`
  stores module positions in the cable editor. Connections are derived from
  references, never stored as a second edge list.

For example, the same protocol connects a filter, a metrics request and Markdown:

```json
{
  "version": 3,
  "pages": [
    {
      "id": "overview",
      "title": "Overview",
      "slug": "overview",
      "requests": [
        {
          "id": "activity",
          "kind": "metrics",
          "label": "Observation count",
          "view": "observations",
          "metrics": [
            { "measure": "count", "aggregation": "count", "as": "count" }
          ],
          "dimensions": [],
          "timeSeries": false,
          "filters": [],
          "filterSource": "controls"
        }
      ],
      "transforms": [],
      "tabs": [
        {
          "id": "main",
          "title": "Main",
          "blocks": [
            {
              "id": "controls",
              "kind": "filter",
              "title": "Scope",
              "layout": { "x": 0, "y": 0, "w": 12, "h": 2 },
              "defaultFilters": []
            },
            {
              "id": "summary",
              "kind": "markdown",
              "title": "Activity",
              "layout": { "x": 0, "y": 2, "w": 12, "h": 2 },
              "input": "activity",
              "content": "**{{row.count}}** observations"
            }
          ]
        }
      ]
    }
  ]
}
```

This explicit document is the authoring boundary for both visual and agent
clients. There is no Views MCP tool in this prototype yet. CRUD and validation
currently live in the project-scoped `views` tRPC router; reads require
`dashboards:read`, writes require `dashboards:CUD`.

## Editing

`?mode=edit` opens the editor. Layout edits the grid. Page settings opens a
separate sidebar for the path, parameter and tabs. Individual widgets, requests
and transforms edit in dialogs. Apply changes updates the draft; Cancel discards
that dialog's edits. Save changes validates and saves the entire document.

Add widget, Add request and Add transform open searchable, iconized catalogs using
shared dashboard illustrations and design-system controls. The part editor reuses
the dashboard dialog, editable heading and compact field rows, with configuration
and preview panes. Column and breakdown selectors support search and clearing.
Filters use the native grammar and retain operators, typed values and parameter
tokens. Invalid, unfinished or oversized filter edits block Apply. Views do not
offer AI filtering, including embedded observations tables.

Data map is a module canvas. Drag an output socket to an input, or select the
output then the input with mouse or keyboard. Rows connect to widget/transform
inputs; filters connect to request filters inputs. Selecting a cable permits
removing it. Module headers drag; positions persist on save. Editing a widget's
Data source changes the same reference as connecting a cable. New API request
inside a widget dialog creates and connects that source.

## Demo gallery and local setup

Start the local stack and seed actual trace drilldowns:

```bash
pnpm run dev
pnpm run seed -- views-agents-demo
```

Sign in as `demo@langfuse.com` / `password` and open
`http://localhost:3000/project/7a88fb47-b4e2-43b8-a06c-a5ce950dc53a/views`.
New view offers live Project explorer and Agents templates, plus 14 synthetic examples.
Examples compose the same request, transform, chart, card, table, Markdown and
trace blocks. Sample data is explicitly labeled; it does not pretend to be
measured project data. Sample trends cover the two weeks before the selected
range end. Default seeded trace IDs power real trace previews; illustrative
scores and business aggregates are separate sample data.

Gallery scenarios include investigation economics, user activity, agent costs,
score libraries and score detail, regressions, experiment reports, calibration,
classification, session outcomes, feedback, reliability, responsiveness,
automation, retention, model efficiency and tenant health. Each example is
editable through the same protocol. No demo-specific rendering components exist.

## Owners

- `definition/` — strict schema, reference validation, templates and gallery.
- `data/` — request preparation, safe Markdown bindings, transforms and execution.
- `gallery/` — bounded synthetic datasets and sample request adapter.
- `blocks/` — widget adapters to existing Langfuse components.
- `page/` — renderer, grid, navigation and runtime controls.
- `editor/` — dialogs, settings sidebar, patch connections and canvas/store.
- `components/` — list, view screen and project home.

## Limits

- Live resource reads use their existing authorization and query semantics.
  Lists display a bounded first page, without continuation fetching. Resource
  metadata queries include all dates; sessions, scores, users and experiments
  apply their native date fields. Each adapter states whether it accepts filters.
  Synthetic score, session and business aggregates remain illustrative; a live
  list adapter does not implement those higher-level aggregations. Arbitrary
  external URLs and user code are not supported.
- Agent spans alone have no generation spend. Live agent summaries omit cost;
  synthetic agent costs explicitly model direct generation attribution.
  Investigation cost is the sum of its modeled generation steps.
- Filter widget preview values are transient. `defaultFilters` in the definition
  supplies reproducible initial values. Time range remains page-level runtime
  context. Filter scope does not automatically propagate through drilldowns.
- Browser Back does not dismiss a popup. Popup links inside popups navigate to
  full pages. A view set as Home may need reload after a drilldown URL changes;
  regular view routes update normally.
- Size, row and node limits are centralized in `VIEW_LIMITS`. The sample gallery
  is bounded and deterministic; it is not a production analytics source.
