# Evolving dashboard widgets without replacing the dashboard model

A dashboard tells us where to put things. A widget tells us what to show there. The dashboard changes preserve that distinction: richer charts and Markdown are stored on the existing widget records, and dashboards continue to reference them through placements.

The database change is small: two columns on `dashboard_widgets`, plus a function and trigger protecting writes from older application versions. The behavior those additions support is more substantial: independently filtered queries, computed series, Markdown, an explicit content format, and conflict detection when two people edit the same saved widget.

This walkthrough describes the implementation as of December 2, 2026. Examples use synthetic IDs. Row examples use Prisma's camelCase names and omit timestamps and author fields; actual PostgreSQL column names include `project_id`, `chart_type`, `chart_config`, and `min_version`. These row examples are not REST request bodies. JSON objects explicitly described as definitions are the actual persisted JSON shape.

## Before: a layout document and a single-query widget

There were already two tables:

| Table               | Responsibility                          | Main content                                                             |
| ------------------- | --------------------------------------- | ------------------------------------------------------------------------ |
| `dashboards`        | Dashboard metadata, filters, and layout | `definition` JSON containing placements                                  |
| `dashboard_widgets` | Reusable saved chart content            | `view`, `metrics`, `dimensions`, `filters`, `chart_type`, `chart_config` |

A dashboard's `definition` could look like this:

<!-- example: layout-before -->

```json
{
  "widgets": [
    {
      "type": "widget",
      "id": "placement_traffic",
      "widgetId": "widget_traffic",
      "x": 0,
      "y": 0,
      "x_size": 6,
      "y_size": 5
    }
  ]
}
```

`id` identifies this placement. `widgetId` identifies the saved widget it displays. Moving or resizing the card changes the placement, not the widget's query. The same widget can have multiple placements, including placements in different dashboards. Editing that shared widget changes what all of those placements display.

These references are stored inside JSON. There is no separate placements table or PostgreSQL foreign key for each `widgetId`; application services manage the references.

The corresponding widget row held one query context:

<!-- example: classic-row-before -->

```json
{
  "id": "widget_traffic",
  "projectId": "project_demo",
  "name": "Observations",
  "description": "Observation count over time.",
  "view": "OBSERVATIONS",
  "dimensions": [],
  "metrics": [
    {
      "measure": "count",
      "agg": "count"
    }
  ],
  "filters": [],
  "chartType": "LINE_TIME_SERIES",
  "chartConfig": {
    "type": "LINE_TIME_SERIES"
  },
  "minVersion": 1
}
```

The `metrics` and `dimensions` fields were already arrays. That did not mean the row could express several independently filtered queries: it had only one `view`, one `filters` array, and one chart configuration. It also had no natural place to store a Markdown document or formulas connecting separately filtered populations.

Legacy Home cards are a second existing placement type. Their content is implemented by a preset component, rather than a saved widget row:

<!-- example: preset-layout-before -->

```json
{
  "widgets": [
    {
      "type": "preset",
      "id": "placement_model_usage",
      "presetId": "home-model-usage",
      "x": 0,
      "y": 0,
      "x_size": 6,
      "y_size": 5
    }
  ]
}
```

Here `presetId` is a component-registry identifier. A preset can contain several tabs, even though its dashboard placement is a single rectangle. That is different from a saved widget with one query.

## After: the same tables, with richer content on the widget

The dashboard layout contract is unchanged. The migration adds only these widget columns:

```sql
ALTER TABLE "dashboard_widgets"
ADD COLUMN "definition" JSONB,
ADD COLUMN "revision" INTEGER NOT NULL DEFAULT 0;
```

Existing rows retain their old columns and get `definition = NULL`, `revision = 0`. There is no content backfill and no replacement of the dashboard documents.

There are now two fields called `definition`, on different tables:

| Field                          | Meaning                                                                         |
| ------------------------------ | ------------------------------------------------------------------------------- |
| `dashboards.definition`        | Placements: widget references, positions, and sizes                             |
| `dashboard_widgets.definition` | Versioned widget content: queries, display configuration, formulas, or Markdown |

There is no new inline-content or `blocks` array in the production dashboard format. Earlier prototype formats are not the storage contract described here.

A classic widget stays classic until it is saved through the new editor. Opening it can produce a new-style definition in memory without changing the database. Saving it upgrades the same widget ID. For the simple example above, the row becomes:

<!-- example: rich-row-after -->

```json
{
  "id": "widget_traffic",
  "projectId": "project_demo",
  "name": "Observations",
  "description": "Observation count over time.",
  "view": "OBSERVATIONS",
  "dimensions": [],
  "metrics": [
    {
      "measure": "count",
      "agg": "count"
    }
  ],
  "filters": [],
  "chartType": "LINE_TIME_SERIES",
  "chartConfig": {
    "type": "LINE_TIME_SERIES"
  },
  "minVersion": 1,
  "definition": {
    "schemaVersion": 1,
    "kind": "multiQuery",
    "config": {
      "title": "Observations",
      "description": "Observation count over time.",
      "queries": [
        {
          "id": "a",
          "label": "Observations",
          "view": "observations",
          "metrics": [
            {
              "id": "m0",
              "measure": "count",
              "aggregation": "count"
            }
          ],
          "dimensions": [],
          "filters": []
        }
      ],
      "display": {
        "chartType": "LINE_TIME_SERIES"
      }
    }
  },
  "revision": 1
}
```

The dashboard can keep its exact original placement. It still points at `widget_traffic`; the richer content is on that row.

For a rich widget, `definition` is authoritative. The old columns are a derived compatibility projection of its first query, written alongside the definition. They are not a second independently editable configuration.

## One chart, several queries, and a formula

A current chart definition uses `schemaVersion: 1` and `kind: "multiQuery"`. The name means multiple queries can feed one visualization; it does not mean one widget contains multiple tabs.

Here is a complete definition for an error-rate chart:

<!-- example: chart -->

```json
{
  "schemaVersion": 1,
  "kind": "multiQuery",
  "config": {
    "title": "Error rate",
    "description": "Errors as a share of all observations.",
    "queries": [
      {
        "id": "A",
        "label": "Errors",
        "view": "observations",
        "metrics": [
          {
            "id": "count",
            "measure": "count",
            "aggregation": "count"
          }
        ],
        "dimensions": [],
        "filters": [
          {
            "type": "stringOptions",
            "column": "level",
            "operator": "any of",
            "value": ["ERROR"]
          }
        ],
        "hidden": true
      },
      {
        "id": "B",
        "label": "All observations",
        "view": "observations",
        "metrics": [
          {
            "id": "count",
            "measure": "count",
            "aggregation": "count"
          }
        ],
        "dimensions": [],
        "filters": [],
        "hidden": true
      }
    ],
    "display": {
      "chartType": "LINE_TIME_SERIES"
    },
    "formulas": [
      {
        "id": "errorRate",
        "label": "",
        "expression": "A.count / B.count",
        "format": "percent"
      }
    ]
  }
}
```

The two queries have separate filters. Both count observations, but only A selects errors. The source series are hidden so the displayed result is the formula. `A.count` and `B.count` are stable references composed from query ID and metric ID; renaming a display label does not rewrite the calculation.

`format: "percent"` expects a ratio. `0.025` becomes 2.5% when displayed, so the expression should not multiply by 100. An empty formula label lets the interface derive a label from the expression. Formula inputs must have compatible breakdown fields; a formula cannot invent a join between unrelated grouped results.

The definition stores the calculation, not precomputed analytics results. The web renderer evaluates formulas over returned operands. The MCP renderer can also evaluate them in its own rendering path. PostgreSQL does not execute the formula or the analytics queries. For this error-rate example, the old-column fallback describes the error count from query A, not the percentage computed from A and B.

The editor deliberately offers one aggregate and at most one explicit breakdown per query. The persisted read and save schemas currently remain broader: up to ten metrics and three dimensions per query, five queries, and five formulas. The simplified editor is therefore a product constraint, not a claim that those JSON arrays have a maximum length of one. A future query optimizer can work on query execution separately from this storage model.

Dashboard time range, environment, and dashboard filters are supplied when rendering. They are not copied into every widget as a permanent date range.

## Markdown is another widget kind

Markdown uses the same widget table and the same placement shape. Its definition is:

<!-- example: markdown -->

```json
{
  "schemaVersion": 1,
  "kind": "markdown",
  "config": {
    "title": "",
    "content": "## Quality\n\nErrors as a share of all observations.\n\n| Signal | Target |\n| --- | --- |\n| Error rate | Below 1% |"
  }
}
```

The editor exposes one content field and a preview. The `title` property remains in the schema for compatibility, but the current editor supplies an empty string. Authors put headings in the Markdown itself.

The service derives a Markdown widget's row `name` from the first nonempty content line, stripping a leading Markdown heading marker. Editing that heading updates the name in the Widgets list. When an older separate title is first folded into the content, that save preserves the existing name; later content-only edits follow the heading. The editor needs no second title field.

The old-column projection is intentionally limited:

<!-- example: markdown-projection -->

```json
{
  "name": "Quality",
  "description": "Text widget; upgrade to view formatted content.\n\n## Quality\n\nErrors as a share of all observations.\n\n| Signal | Target |\n| --- | --- |\n| Error rate | Below 1% |",
  "view": "OBSERVATIONS",
  "dimensions": [],
  "metrics": [],
  "filters": [],
  "chartType": "NUMBER",
  "chartConfig": {
    "type": "NUMBER"
  },
  "minVersion": 1
}
```

An old binary can retain that text, but it does not acquire a Markdown renderer. With no metrics, its chart area can show an invalid-query panel. This fallback preserves content; it is not equivalent rendering after a binary rollback.

## Format version, row revision, and query-engine version are different

Three numbers answer different questions:

| Field                          | Question answered                                                        | What changes it?                           |
| ------------------------------ | ------------------------------------------------------------------------ | ------------------------------------------ |
| `definition.schemaVersion`     | Which whole-widget contract defines this JSON?                           | A breaking change to that contract         |
| `dashboard_widgets.revision`   | Am I saving over the same row state I originally loaded?                 | A guarded content save                     |
| `dashboard_widgets.minVersion` | What minimum analytics query-engine capability does this widget require? | The measures, dimensions, and filters used |

A widget can remain on schema version 1 across hundreds of saves. Its revision advances while its schema stays the same. Chart and Markdown definitions share **one contract version**. `kind` selects the content type within that contract; it does not have an independent version counter.

A complete minimal chart under this contract looks like this:

<!-- example: minimal-chart -->

```json
{
  "schemaVersion": 1,
  "kind": "multiQuery",
  "config": {
    "title": "Observations",
    "description": "Observation count over time.",
    "queries": [
      {
        "id": "A",
        "label": "Observations",
        "view": "observations",
        "metrics": [
          { "id": "count", "measure": "count", "aggregation": "count" }
        ],
        "dimensions": [],
        "filters": []
      }
    ],
    "display": { "chartType": "LINE_TIME_SERIES" }
  }
}
```

The Markdown example above uses the same `schemaVersion: 1`. We use `schemaVersion` instead of `widgetSchemaVersion` because it is already inside a widget definition, and instead of bare `version` to distinguish it from row revisions and query-engine versions.

The versioning rules apply to the entire contract:

- A breaking change increments `schemaVersion` for **all newly written definitions**, even when a particular kind's config did not change. A future query-builder replacement could therefore move both new chart and new Markdown writes to schema version 2.
- A new optional field or a new kind is additive and does not by itself increment the version. An older reader may still be unable to render that unfamiliar kind; it must show an unsupported-widget state rather than guess or discard content.
- Persisted records do not change versions just because the application upgrades. After this contract ships, readers and explicit migrations will need to account for supported older global schema versions.
- `kind` stays stable: a chart does not become `multiQueryV2` when the schema changes.

The old kind-specific `version` envelopes and saved tabbed-chart prototypes were never deployed. They are intentionally not accepted by this initial schema. There is no adapter or database backfill for those experimental JSON values. Existing classic widgets, whose `definition` is null, remain supported through their original query columns. Existing legacy Home presets remain supported and retain their explicit conversion flow.

`minVersion` is derived from query requirements across the chart's queries. Updates preserve an existing higher minimum. It is not the application release number, PostgreSQL migration number, or widget schema version.

| Stored content                         | Read               | Save                                                  |
| -------------------------------------- | ------------------ | ----------------------------------------------------- |
| `definition: null`                     | Classic columns    | Classic write path, or upgrade through the new editor |
| `schemaVersion: 1, kind: "multiQuery"` | One chart          | Widget editor or MCP                                  |
| `schemaVersion: 1, kind: "markdown"`   | Markdown           | Widget editor or MCP                                  |
| Old experimental `version` envelopes   | Unsupported widget | Recreate using the current schema                     |

Unknown or malformed saved definitions are returned with `invalid: true` and their stored fields preserved. The dashboard shows a broken-widget card in the original placement. It does not erase the JSON or silently remove the widget. Unsupported dashboard layouts are likewise rejected without rewriting them.

## Revisions protect the widget being edited

A new user-authored rich widget starts at revision 1. Upgrading a classic widget at revision 0 also produces revision 1. Managed chart and Markdown widgets resolve from the code catalog without database rows; their publication timestamp identifies the revision for an in-flight edit. Cloning creates independent project-owned widgets at revision 1.

An update supplies the revision the editor loaded. This is the internal save-service input, not a public REST PATCH body:

<!-- example: save-input -->

```json
{
  "widgetId": "widget_traffic",
  "expectedRevision": 1,
  "definition": {
    "schemaVersion": 1,
    "kind": "multiQuery",
    "config": {
      "title": "Observations",
      "description": "Observation count over time.",
      "queries": [
        {
          "id": "a",
          "label": "Observations",
          "view": "observations",
          "metrics": [
            {
              "id": "m0",
              "measure": "count",
              "aggregation": "count"
            }
          ],
          "dimensions": [],
          "filters": []
        }
      ],
      "display": {
        "chartType": "LINE_TIME_SERIES"
      }
    }
  }
}
```

The service updates only the matching project, widget ID, and revision, incrementing the revision atomically. Conceptually:

```sql
UPDATE dashboard_widgets
SET definition = :validated_definition,
    revision = revision + 1
    -- The derived classic columns and audit metadata are updated too.
WHERE id = :widget_id
  AND project_id = :project_id
  AND revision = :expected_revision;
```

Suppose two editors load revision 1. The first save succeeds and stores revision 2. The second save still expects revision 1, so it matches no row and receives a conflict asking for a reload. It cannot silently replace the first save.

A revision is not a history table. Revision 2 does not let us retrieve revision 1, and it is not an undo mechanism. It also does not protect the whole dashboard: there is no dashboard revision column or general client-side compare-and-swap for layout saves. Ordinary dashboard layout saves still replace the layout document. Operations that create widgets and change placements together use transactions and dashboard row locks to keep those particular operations atomic.

The updated classic write path also increments revision and requires `definition IS NULL`. That prevents a classic save racing with an upgrade from replacing the compatibility columns of a newly rich widget.

## Why there is a PostgreSQL function

Application-level checks protect requests handled by the new application. They cannot change the behavior of an older binary still running during a rolling deployment or rollback.

Consider a rich widget whose first query is projected into the classic columns. An old binary does not know `definition` exists. It changes `metrics` and reports success. A new renderer continues to read the unchanged definition, so the user's edit appears to disappear, and the compatibility projection has drifted from its source.

The database guard prevents this unaware write. The migration installs the following function and trigger:

```sql
CREATE FUNCTION reject_unversioned_widget_update() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'Editing a versioned widget requires a new revision'
        USING ERRCODE = '23514',
              CONSTRAINT = 'versioned_widget_update_requires_revision';
END;
$$;

CREATE TRIGGER guard_versioned_widget_update
BEFORE UPDATE ON dashboard_widgets
FOR EACH ROW
WHEN (
    OLD.definition IS NOT NULL AND NEW.revision <= OLD.revision AND
    ROW(OLD.definition, OLD.name, OLD.description, OLD.view, OLD.dimensions,
        OLD.metrics, OLD.filters, OLD.chart_type, OLD.chart_config, OLD.min_version)
    IS DISTINCT FROM
    ROW(NEW.definition, NEW.name, NEW.description, NEW.view, NEW.dimensions,
        NEW.metrics, NEW.filters, NEW.chart_type, NEW.chart_config, NEW.min_version)
)
EXECUTE FUNCTION reject_unversioned_widget_update();
```

The trigger calls the function only when all three conditions are true:

1. The old row already has a non-null definition.
2. The update does not advance its revision.
3. The definition or one of its content/projection fields actually changes.

The function's entire job is to raise a constraint error. It needs no successful `RETURN NEW` path because the trigger only invokes it for a rejected update. A trigger can compare `OLD` and `NEW`; an ordinary row check constraint does not provide that previous-row comparison.

The guard allows classic rows, unchanged writes, and metadata-only updates. It rejects an old writer's content update, including an attempt to clear a rich definition without advancing revision. It does not validate JSON, increment revisions, execute queries, retain history, enforce tenant permissions, or prevent deletions. A writer that deliberately advances revision can pass the trigger; schema validation and expected-revision checks still belong in the application.

This explains why the database guard and application revision check both exist. One detects a stale edit from an aware client. The other rejects writes from applications that do not know the new contract at all.

## Converting Home cards changes placements, not the storage model

An existing cloned dashboard can keep its preset cards. Editing a tabbed card offers explicit conversion: one original chart becomes one saved widget. The conversion creates the widget rows and replaces the placement in a transaction. The first chart retains the original placement ID and geometry; additional charts occupy new rows below the source row, shifting later content down.

For a four-chart, half-width card with no other content in this example, the converted layout can be:

<!-- example: converted-layout -->

```json
{
  "widgets": [
    {
      "type": "widget",
      "id": "placement_model_usage",
      "widgetId": "widget_cost_model",
      "x": 0,
      "y": 0,
      "x_size": 6,
      "y_size": 5
    },
    {
      "type": "widget",
      "id": "placement_cost_type",
      "widgetId": "widget_cost_type",
      "x": 0,
      "y": 5,
      "x_size": 6,
      "y_size": 5
    },
    {
      "type": "widget",
      "id": "placement_usage_model",
      "widgetId": "widget_usage_model",
      "x": 6,
      "y": 5,
      "x_size": 6,
      "y_size": 5
    },
    {
      "type": "widget",
      "id": "placement_usage_type",
      "widgetId": "widget_usage_type",
      "x": 0,
      "y": 10,
      "x_size": 6,
      "y_size": 5
    }
  ]
}
```

Each `widgetId` now points at an ordinary chart widget row using schema version 1. There is no special “converted Home card” content kind. The final row has an empty right-hand slot; later dashboard content is moved below the inserted rows rather than having the new charts appended at the dashboard's end.

The conversion service checks that the original preset placement still matches. A stale placement rejects the conversion instead of partially inserting charts. Preset conversion and the schema version of a saved widget are separate concerns.

The existing managed dashboard registry rows have `projectId: null`; they preserve dashboard metadata and the Home-dashboard foreign key. Eligible authors see layouts and chart/Markdown definitions resolved directly from the code catalog. Other readers keep the original curated layout until rollout. The worker does not publish new managed widget rows. Cloning snapshots those definitions into project-owned widgets and rewrites their placement references in the same transaction. Editing managed content follows that clone-first flow. Saved project copies remain independent of future catalog updates, and old copies that still reference catalog IDs remain readable.

## What REST, MCP, and Halo see

Storage and public API naming are related but not identical. For example, the public API represents the original placement as:

<!-- example: public-placement -->

```json
{
  "type": "widget",
  "id": "placement_traffic",
  "widgetId": "widget_traffic",
  "x": 0,
  "y": 0,
  "width": 6,
  "height": 5
}
```

The adapter maps `width`/`height` to stored `x_size`/`y_size`. Classic public widget views use names such as `observations`, while the Prisma row uses `OBSERVATIONS`. Classic metrics use `agg`; metrics inside a rich definition use `aggregation` and have stable IDs.

REST and MCP read paths expose rich definitions and revisions alongside classic fields. That does not make the legacy public widget write contract a rich authoring endpoint. A non-null `definition` in public widget POST/PATCH is rejected. An omitted or null definition does not opt into rich writes; null is ignored by the classic input shape, and a PATCH still needs an actual supported update field. Classic PATCH against an already rich widget is rejected with a conflict.

MCP provides `saveDashboardWidget` and a widget guide for versioned definitions. Project API keys require dashboard write permission. Halo rechecks its key creator's dashboard permissions and requires explicit write approval. When the deployment exposes analytics tools, `renderWidget` renders saved or supplied definitions, including Markdown and formulas. External MCP Apps hosts display its widget view; Halo renders the returned widget payload natively in the conversation. These previews show the data returned for that call. Reading/rendering a rich widget and authoring one are separate capabilities.

## Deployment and rollback: additive does not mean identical

Apply the schema migration before deploying code that reads the new columns. Update all readers before enabling rich authoring. Existing classic widgets need no content migration.

All authorized readers can see complete saved rich widgets. Project edit permission controls authoring. Classic widgets open in the same editor and acquire a versioned definition only when saved; the classic REST write path remains available for unconverted widgets.

A binary rollback is more limited. An old renderer can use a chart's first-query projection, but it cannot reconstruct the other queries, formulas, or full Markdown presentation. The database guard blocks old content writes to rich rows, potentially surfacing an old application's generic save error. Keep both new columns and the trigger during a rollback. Dropping the definition column would destroy the richer content.

The design therefore preserves the existing widget identity and placement model while extending widget content. Its deliberate costs are a derived compatibility projection, explicit format dispatch, and a narrow database guard for mixed-version writers. Those costs should stay visible when the next query builder arrives.

## Implementation references

- [Prisma schema](../../../../packages/shared/prisma/schema.prisma): the two existing tables and new widget fields.
- [Migration](../../../../packages/shared/prisma/migrations/20261203105300_add_widget_definitions/migration.sql): additive columns, function, and trigger.
- [Dashboard placement schemas](../../../../packages/shared/src/features/dashboards/index.ts): saved-widget and preset references.
- [Widget definition schemas and adapters](../../../../packages/shared/src/features/dashboards/widgetDefinition.ts): global schema version, kind dispatch, and classic adaptation.
- [Chart configuration schemas](../../../../packages/shared/src/features/dashboards/multiQuery.ts): queries, formulas, display options, and validation.
- [Widget save service](../../../../packages/shared/src/server/services/DashboardService/widget-definition-storage.ts): projection, revisions, locks, and transactional placement writes.
- [Dashboard service](../../../../packages/shared/src/server/services/DashboardService/DashboardService.ts): classic-write guards and copying.
- [Chart conversion](../../../../packages/shared/src/server/services/DashboardService/chart-conversion.ts): explicit splitting into independent widgets.
- [Storage regression tests](../../__tests__/server/dashboard-blocks.servertest.ts): shared placements, stale revisions, protected classic writes, and upgrade behavior.
