# View patch format

A view is a Pure Data-style patch: nodes with typed inlets and outlets, plus wires. The runtime evaluates the graph in topological order. There is no user code. Numbers move through the formula grammar; rows move through the filter grammar.

`projectId` is not a field. The session route supplies it when a query node calls an existing API.

## Document

```json
{
  "version": 1,
  "nodes": [
    {
      "id": "agents",
      "type": "query.metadataValues",
      "x": 40,
      "y": 40,
      "params": { "key": "gen_ai.agent.name", "rangeDays": 14 }
    }
  ],
  "connections": [
    {
      "id": "w1",
      "fromNode": "agents",
      "fromOutlet": "values",
      "toNode": "each",
      "toInlet": "list"
    }
  ]
}
```

Limits: 64 KB of JSON, 60 nodes, 80 connections. Ids match `^[A-Za-z][A-Za-z0-9_-]{0,63}$`. One connection per inlet. At most one `router` node. Cycles are rejected.

## Ports

| Type      | Meaning                                                |
| --------- | ------------------------------------------------------ |
| `boolean` | Page gate from the router                              |
| `string`  | One label or route param                               |
| `number`  | Scalar, or `null` when a query failed                  |
| `list`    | Distinct strings                                       |
| `table`   | `{ columns, rows }`                                    |
| `series`  | `{ t, v }[]` time buckets                              |
| `any`     | A query or merge result; the consumer checks the shape |

An unconnected inlet is absent. `transform.formula` treats an absent number as `0`.

## Nodes

Query nodes name a read. The host runs them with the session `projectId`. The patch never carries a project id.

| Type                   | Inlets                     | Outlets                                              | Params                           |
| ---------------------- | -------------------------- | ---------------------------------------------------- | -------------------------------- |
| `query.metadataValues` |                            | `values: list`                                       | `key`, `rangeDays` (1–90)        |
| `query.metrics`        | `filterValue?: string`     | `result: any`                                        | See below                        |
| `transform.filter`     | `table`                    | `table`                                              | `where`                          |
| `transform.forEach`    | `list`                     | `item: string`                                       |                                  |
| `transform.formula`    | `a`, `b?`, `c?` numbers    | `value: number`                                      | `expression`                     |
| `transform.merge`      | `a`, `b`                   | `out: any`                                           |                                  |
| `transform.select`     | `table`                    | `table`                                              | `columns` (1–8 names)            |
| `visual.chart`         | `page?`, `series`          |                                                      | `title`, `kind` `line` or `bar`  |
| `visual.number`        | `page?`, `value`           |                                                      | `title`                          |
| `visual.table`         | `page?`, `table`           |                                                      | `title`                          |
| `visual.cards`         | `page?`, `title`, `value?` |                                                      | `hrefTemplate`                   |
| `visual.text`          | `page?`, `text?`           |                                                      | `text`, `tone` `title` or `body` |
| `visual.link`          | `page?`, `label?`          |                                                      | `label`, `href`                  |
| `router`               |                            | `index: boolean`, `detail: boolean`, `agent: string` |                                  |

`query.metrics` params:

- `measure`: `count`, `latency`, `traceId`, `uniqueUserIds`, `uniqueSessionIds`
- `aggregation`: `count` (only with `count`), `avg` (only with `latency`), `uniq` (only with the id measures)
- `rangeDays`, `timeSeries`, `granularity` (`hour`, `day`, `week`)
- `metadataKey`: when set, a connected `filterValue` becomes a metadata `=` filter. An empty filter value skips the query.
- `column` / `columnValue`: optional `level`, `type`, or `name` equality (`any of`)
- `dimension`: empty, or `name`, `type`, `level`, `userId`. A dimension returns a table and cannot combine with `timeSeries`.

The host calls `events.metadataValues` and `dashboard.executeQuery` (observations, version `v2`). No other endpoint is reachable from a patch.

## Evaluation

- Wires drive order. A node runs after the nodes feeding its inlets.
- `transform.forEach` binds `item` for every downstream node and keeps the first 10 list values.
- A visual with a `page` inlet renders only when that boolean is true. Query nodes that only feed hidden visuals do not run.
- One evaluation issues at most 25 query calls.
- `transform.merge` unions lists, sums series and numbers by key, and sums tables on their first column.
- `transform.filter` `where` is `column op value` joined by `and`. Operators: `=`, `!=`, `>`, `<`, `>=`, `<=`, `contains`.
- `transform.formula` is `+ - * /`, parentheses, and `abs`, `min`, `max`, `round`. Names are the inlets `a`, `b`, and `c`.

## Router and URLs

The view URL is `/project/{projectId}/views/{viewId}` and `/project/{projectId}/views/{viewId}/{agent}`.

The `router` node reads that suffix. `index` is true on the bare view URL. `detail` is true when one path segment is present, and `agent` is that segment. Links use a single leading-slash path (`/{title}`, `/`). Other URLs are rejected.

`?mode=edit` opens the canvas. The path still selects the router page, so live values in the editor match the page on screen.
