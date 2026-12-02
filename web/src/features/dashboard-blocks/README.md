# Dashboard widgets

Charts and Markdown are saved widgets. A dashboard stores their placements, including the widget ID, position and size. The Widgets section lists the same saved objects used by dashboards. Editing a widget changes its shared definition everywhere it is placed.

Employees use the new editor by default in **Internal view**, from both dashboards and the Widgets section, with project edit permission. **View mode → External view** restores classic authoring. The standard customer preview is prepared behind a globally disabled availability gate. A chart widget contains one visualization, several independently filtered queries, and browser-computed formulas. Add Markdown to explain the charts. All authorized dashboard readers see saved widgets, including customers and employees using External view.

Saving a classic widget in the new editor converts that shared widget to a versioned definition. Readers without authoring access see it without an Edit action; direct widget links open a read-only view. Classic widgets that have not been converted retain their existing editor. Dashboard cloning preserves both kinds of widget placements, while editing or duplicating a converted widget requires authoring access.

For a worked explanation of the database changes, JSON formats, revisions, and rollback guard, see [Evolving dashboard widgets](widget-storage-walkthrough.md).

## Storage and compatibility

The existing `DashboardWidget` record owns the content. Its nullable `definition` JSON uses one global contract: `{ schemaVersion: 1, kind: "multiQuery" | "markdown", config }`. The schema version belongs to the whole widget contract; `kind` selects its content shape. Breaking changes advance the schema version for all new writes; additive kinds or optional fields do not. A chart config owns its queries, display settings and formulas. Unshipped kind-specific version envelopes and tabbed rich-widget formats are not accepted. `revision` increments on definition saves and detects concurrent edits. A widget with no definition uses its existing view, metrics, dimensions, filters, chart type and chart configuration.

The PostgreSQL migration `20261126230000_add_widget_definitions` adds `definition` and `revision` to `dashboard_widgets`. Existing rows retain their original content and start with revision zero. The migration requires no data backfill.

The original columns provide a compatibility projection of a rich widget's first query. Applications predating the definition field can display the first-query projection of charts. They cannot display the complete series or formulas. Markdown preserves its title and full text in the classic description, with an upgrade notice. It has no fake metric: the old chart renderer shows an invalid-query panel beneath that text because it has no Markdown renderer. Current servers reject classic updates that would overwrite a rich widget through the old editor or API. Deploy the schema migration before the updated application and deploy the new reader to all web replicas before enabling authoring.

The same migration also installs a PostgreSQL trigger. Updates to a rich widget's content or compatibility projection must advance its revision. This rejects writes from older binaries, including attempts to clear the definition, while classic widgets and unchanged updates remain writable. Old clients may show a generic save error; the database preserves the saved rich content.

Prefer turning off authoring on the updated application to rolling back its binaries. A rollback can still read the first-query projection, but cannot edit rich widgets. Retain both additive columns and the trigger during rollback. Dropping the columns destroys saved rich content. Widgets whose definition is null continue to use the classic columns.

Dashboards use their existing `widgets` array of placements. Saving a chart creates or updates a widget record. Adding it to a dashboard creates a placement with that widget ID. Converting a Home card preserves its placement ID and geometry for the first original chart; additional charts fill new rows directly below the source row, moving following content down. The chart content is saved on the widget.

Dashboard documents contain placements only. Existing classic widgets remain readable without a JSON definition. All newly authored charts and Markdown use the widget definition above.

Dashboard navigation lists metadata without parsing the layout, so one unsupported saved layout cannot prevent opening other dashboards in its project. Opening an unsupported layout reports an error and leaves its stored JSON untouched. The list does not migrate or repair it. Public API exports still validate complete dashboard documents.

Local databases shared with experimental branches may contain inline `text` or `query` placements, or a separate `blocks` array. These are prototype formats, not released dashboard formats. Do not seed them for this branch or silently convert them to empty layouts. Use the current seed CLI and saved-widget placements for shared design work; retain the original prototype checkout when inspecting its older fixtures.

Malformed saved widgets are returned with `invalid: true`, their identity and metadata, and the original stored JSON fields. Valid widgets return `invalid: false`. Lists retain them and dashboards show an error card in the original placement. Failed parsing never deletes content or silently removes a placement. Unknown formats cannot be edited; known configurations with query errors remain editable for repair.

## Home card templates

For employees in Internal view, the Add widget interface offers the Home cards as starting templates. Choosing a template selects one starting chart and opens the editor. Editing an existing Home card opens a confirmation listing the separate widgets it will create. Each original chart becomes one widget; auxiliary total templates are not added during conversion. Cancel changes nothing. Convert creates all listed widgets and replaces the source placement and inserts any additional chart rows in one transaction; stale source placements reject the entire change.

Managed dashboards retain their original stored layouts. Eligible users see new layouts containing only charts and Markdown, at the same IDs; other users see the original layouts. Managed chart and Markdown definitions resolve directly from the code catalog, without a worker publication or database copy. Cloning saves the viewed layout and snapshots each referenced catalog widget into a project-owned row, so later catalog changes do not alter the copy. Managed Home dashboards are copied into the project before editing. The copy becomes the editable destination. Existing preset readers remain available for dashboards that still contain preset placements.

For enabled authors, importing a dashboard containing legacy Home cards is rejected before any writes. Convert those cards before exporting, or add their replacements from Templates. Classic import behavior remains unchanged in External view and for customers.

The available templates cover traces, model costs, scores, observations over time, model usage, user consumption, scores over time, trace latency, generation latency, observation latency, model latencies, and score analytics. Template configuration accounts for the project's read path. Some legacy category and score analytics templates use the existing Home queries to preserve their data semantics.

## Authoring and API contract

`dashboardWidgets.saveDefinition` saves the versioned content with the expected widget revision. It can create a placement or replace an existing placement in the same transaction. The server checks employee eligibility, Internal view and project edit permission. Reading saved definitions requires the normal project read scope.

Employee eligibility uses the exact account email domains `@langfuse.com` and `@clickhouse.com`, case-insensitively. Internal view is the existing employee default. Switching to External view disables authoring in both the UI and the server guard. While the customer-preview availability gate is disabled, stored preview grants cannot enable authoring. Enabling the gate exposes the standard preview without project allowlists.

REST and MCP get/list expose saved widget definitions and revisions alongside the classic fields. Project keys can round-trip dashboard placements, preserving their widget references. Public widget POST/PATCH schemas do not accept `definition`; requests carrying a non-null definition return 400. Public rich-widget authoring is not available yet. Classic PATCH requests targeting a rich widget return 409 rather than overwrite its content. Rich widget content is edited through the gated interface or Halo's separate `saveDashboardWidget` tool. That tool requires explicit write approval and rechecks its server-issued key creator's current policies and feature access. `getDashboardWidgetGuide` provides the schema and examples; Halo inspects real project fields before choosing filtered populations. MCP `renderWidget` renders saved and ad-hoc definitions, computes formulas from returned operands, and renders Markdown without an analytics query. Unsupported saved definition formats remain visible as broken-widget cards without modifying their stored JSON.

Direct saved-widget links also render for readers without authoring access. MCP source links carry the effective query time range into that page.

## Frontend ownership

The `multi-query/` subtree owns query editing, execution, formulas and chart rendering. `DashboardBlockEditor` hosts the content editor. Dashboard and widget entry points supply saved widget identity and revision, and save through the widget service. Widget rendering is available independently of authoring eligibility.

The chart editor uses compact From, Where, Aggregate and Group by rows, inline naming, and a chart-type row that becomes a dropdown in narrow previews. Formula references display series letters while stored expressions retain stable metric IDs. Source visibility is independent of deletion, so a single source can be hidden while its formula remains plotted. Preview updates automatically.

Full-width Markdown measures its content and reflows the grid without persisting viewport-dependent heights. Its actions and border appear on hover or focus.

`DashboardWidgetsGrid` supplies Home-card editing and clone-first behavior around the regular placement grid. There is no inline dashboard content renderer or separate layout mode.
