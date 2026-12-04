import { compileFilter } from "./filterExpr";
import { evaluateFormula } from "./formula";
import { PATCH_LIMITS } from "./limits";
import {
  queryRequestKey,
  type QueryRequest,
  type ResolvedQuery,
} from "./queryRequest";
import { nodeRegistry, type NodeType } from "./registry";
import type { Patch, PatchNode } from "./schema";
import { asBoolean, asList, asNumber, asString, type Signal } from "./signals";

const PENDING = Symbol("pending");
type Pending = typeof PENDING;
type Value = Signal | Pending;

export type NodeFrame = {
  key: string;
  inlets: Partial<Record<string, Signal>>;
  outlet?: Signal;
};

export type NodeEvaluation = {
  status: "ready" | "pending" | "hidden" | "error";
  message?: string;
  inlets?: Partial<Record<string, Signal>>;
  outlet?: Signal;
  frames?: NodeFrame[];
};

export type Evaluation = {
  errors: string[];
  warnings: string[];
  route: { page: "index" | "detail" | "unknown"; agent: string };
  pending: QueryRequest[];
  nodes: Record<string, NodeEvaluation>;
};

type Binding = Record<string, string>;

export function matchRoute(path: string[]) {
  if (path.length === 0) return { page: "index" as const, agent: "" };
  if (path.length === 1) {
    return { page: "detail" as const, agent: decodeSegment(path[0] ?? "") };
  }
  return { page: "unknown" as const, agent: "" };
}

function decodeSegment(segment: string) {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

/**
 * Evaluate a patch. Query nodes call `resolve`; a missing result is returned
 * in `pending` and the node stays pending. The caller fetches those requests
 * and evaluates again.
 */
export function evaluatePatch(
  patch: Patch,
  options: {
    path: string[];
    resolve: (request: QueryRequest) => ResolvedQuery | undefined;
    scope?: "visible" | "all";
  },
): Evaluation {
  const scope = options.scope ?? "visible";
  const route = matchRoute(options.path);
  const errors: string[] = [];
  const warnings: string[] = [];
  const pending: QueryRequest[] = [];
  const pendingKeys = new Set<string>();
  const seenQueries = new Set<string>();
  const nodesById = new Map(patch.nodes.map((node) => [node.id, node]));
  const incoming = new Map<string, Patch["connections"]>();
  for (const node of patch.nodes) incoming.set(node.id, []);
  for (const connection of patch.connections) {
    incoming.get(connection.toNode)?.push(connection);
  }
  const memo = new Map<string, Value>();
  const stack = new Set<string>();
  const seen = new Set<string>();
  let cappedForEach = false;

  const need = (request: QueryRequest): Value => {
    const key = queryRequestKey(request);
    if (!seenQueries.has(key)) {
      if (seenQueries.size >= PATCH_LIMITS.maxQueries) {
        errors.push("This patch runs more than 25 queries");
        return emptyQuery(request);
      }
      seenQueries.add(key);
    }
    const resolved = options.resolve(request);
    if (!resolved) {
      if (!pendingKeys.has(key)) {
        pendingKeys.add(key);
        pending.push(request);
      }
      return PENDING;
    }
    if (!resolved.ok) {
      errors.push(resolved.message);
      return emptyQuery(request);
    }
    return resolved.signal;
  };

  function evalOutlet(nodeId: string, outlet: string, binding: Binding): Value {
    const memoKey = `${nodeId}\0${outlet}\0${bindingKey(binding)}`;
    const cached = memo.get(memoKey);
    if (cached) return cached;
    if (stack.has(memoKey)) {
      errors.push("Patch contains a cycle");
      return { t: "number", v: null };
    }
    stack.add(memoKey);
    seen.add(nodeId);
    const node = nodesById.get(nodeId);
    let value: Value = { t: "number", v: null };
    if (!node) {
      errors.push("Connection is missing a node");
    } else if (node.type === "router") {
      value = routerOutlet(outlet, route);
    } else if (node.type === "transform.forEach" && outlet === "item") {
      value = { t: "string", v: binding[nodeId] ?? "" };
    } else {
      const inlets = evalInlets(nodeId, binding);
      value =
        inlets === PENDING ? PENDING : compute(node, inlets, need, errors);
    }
    stack.delete(memoKey);
    memo.set(memoKey, value);
    return value;
  }

  function evalInlets(
    nodeId: string,
    binding: Binding,
  ): Partial<Record<string, Signal>> | Pending {
    const values: Partial<Record<string, Signal>> = {};
    let waiting = false;
    for (const connection of incoming.get(nodeId) ?? []) {
      const value = evalOutlet(
        connection.fromNode,
        connection.fromOutlet,
        binding,
      );
      if (value === PENDING) waiting = true;
      else values[connection.toInlet] = value;
    }
    return waiting ? PENDING : values;
  }

  const pageIsOpen = (node: PatchNode): boolean | Pending => {
    const connection = (incoming.get(node.id) ?? []).find(
      (item) => item.toInlet === "page",
    );
    if (!connection) return true;
    const value = evalOutlet(connection.fromNode, connection.fromOutlet, {});
    if (value === PENDING) return PENDING;
    return asBoolean(value);
  };

  const fanoutOf = (
    nodeId: string,
    binding: Binding,
  ): string | "nested" | null => {
    const visit = new Set<string>();
    let found: string | null = null;
    const walk = (id: string): "nested" | null => {
      if (visit.has(id)) return null;
      visit.add(id);
      for (const connection of incoming.get(id) ?? []) {
        const source = nodesById.get(connection.fromNode);
        if (
          source?.type === "transform.forEach" &&
          connection.fromOutlet === "item"
        ) {
          if (binding[source.id] === undefined) {
            if (found && found !== source.id) return "nested";
            found = source.id;
          }
          continue;
        }
        const nested = walk(connection.fromNode);
        if (nested) return nested;
      }
      return null;
    };
    const nested = walk(nodeId);
    if (nested) return "nested";
    return found;
  };

  const listItems = (forEachId: string): string[] | Pending => {
    const connection = (incoming.get(forEachId) ?? []).find(
      (item) => item.toInlet === "list",
    );
    if (!connection) return [];
    const value = evalOutlet(connection.fromNode, connection.fromOutlet, {});
    if (value === PENDING) return PENDING;
    const items = asList(value);
    if (items.length > PATCH_LIMITS.maxForEach && !cappedForEach) {
      cappedForEach = true;
      warnings.push("For each kept the first 10 values");
    }
    return items.slice(0, PATCH_LIMITS.maxForEach);
  };

  const evalBound = (
    node: PatchNode,
    binding: Binding,
  ): NodeFrame | Pending => {
    const inlets = evalInlets(node.id, binding);
    if (inlets === PENDING) return PENDING;
    const outletName = nodeRegistry[node.type].outlets[0]?.name;
    let outlet: Signal | undefined;
    if (outletName && node.type !== "transform.forEach") {
      const value = evalOutlet(node.id, outletName, binding);
      if (value === PENDING) return PENDING;
      outlet = value;
    }
    return { key: bindingKey(binding), inlets, outlet };
  };

  const evaluateNode = (node: PatchNode): NodeEvaluation => {
    if (scope === "visible" && nodeRegistry[node.type].category === "visual") {
      const open = pageIsOpen(node);
      if (open === PENDING) return { status: "pending" };
      if (!open) return { status: "hidden" };
    }
    if (node.type === "transform.forEach") {
      const items = listItems(node.id);
      if (items === PENDING) return { status: "pending" };
      return {
        status: "ready",
        message: `${items.length} values`,
        inlets: { list: { t: "list", v: items } },
      };
    }
    const fan = fanoutOf(node.id, {});
    if (fan === "nested") {
      return { status: "error", message: "Nested for each is not supported" };
    }
    if (fan) {
      const items = listItems(fan);
      if (items === PENDING) return { status: "pending" };
      const frames: NodeFrame[] = [];
      let waiting = false;
      for (const item of items) {
        const frame = evalBound(node, { [fan]: item });
        if (frame === PENDING) waiting = true;
        else frames.push({ ...frame, key: item });
      }
      if (waiting && frames.length === 0) return { status: "pending" };
      return {
        status: waiting ? "pending" : "ready",
        frames,
        outlet: frames[0]?.outlet,
        inlets: frames[0]?.inlets,
      };
    }
    const frame = evalBound(node, {});
    if (frame === PENDING) return { status: "pending" };
    return { status: "ready", inlets: frame.inlets, outlet: frame.outlet };
  };

  const nodes: Record<string, NodeEvaluation> = {};
  for (const node of patch.nodes) {
    if (nodeRegistry[node.type].category !== "visual") continue;
    nodes[node.id] = evaluateNode(node);
  }
  for (const id of seen) {
    const node = nodesById.get(id);
    if (node && !nodes[id]) nodes[id] = evaluateNode(node);
  }
  for (const node of patch.nodes) {
    if (!nodes[node.id]) nodes[node.id] = { status: "hidden" };
  }

  return {
    errors: [...new Set(errors)],
    warnings,
    route,
    pending,
    nodes,
  };
}

function compute(
  node: PatchNode,
  inlets: Partial<Record<string, Signal>>,
  need: (request: QueryRequest) => Value,
  errors: string[],
): Value {
  try {
    if (node.type === "query.metadataValues") {
      return need({
        op: "metadataValues",
        key: node.params.key,
        rangeDays: node.params.rangeDays,
      });
    }
    if (node.type === "query.metrics") {
      const connected = inlets.filterValue !== undefined;
      const filterValue = connected ? asString(inlets.filterValue) : "";
      if (connected && node.params.metadataKey && !filterValue) {
        return emptyMetrics(node.params);
      }
      return need({
        op: "metrics",
        measure: node.params.measure,
        aggregation: node.params.aggregation,
        rangeDays: node.params.rangeDays,
        timeSeries: node.params.timeSeries,
        granularity: node.params.granularity,
        metadataKey: connected ? node.params.metadataKey : "",
        filterValue: connected ? filterValue : "",
        column: node.params.column,
        columnValue: node.params.columnValue,
        dimension: node.params.dimension,
      });
    }
    if (node.type === "transform.filter") {
      const table = inlets.table;
      if (!table || table.t !== "table")
        return { t: "table", columns: [], rows: [] };
      const keep = compileFilter(node.params.where);
      return {
        t: "table",
        columns: table.columns,
        rows: table.rows.filter((row) => keep(row)),
      };
    }
    if (node.type === "transform.formula") {
      const value = evaluateFormula(node.params.expression, {
        a: asNumber(inlets.a),
        b: asNumber(inlets.b),
        c: asNumber(inlets.c),
      });
      return { t: "number", v: value };
    }
    if (node.type === "transform.merge") {
      if (!inlets.a || !inlets.b)
        return inlets.a ?? inlets.b ?? { t: "number", v: null };
      return mergeSignals(inlets.a, inlets.b);
    }
    if (node.type === "transform.select") {
      const table = inlets.table;
      if (!table || table.t !== "table")
        return { t: "table", columns: [], rows: [] };
      return {
        t: "table",
        columns: node.params.columns,
        rows: table.rows.map((row) => {
          const next: Record<string, string | number | null> = {};
          for (const column of node.params.columns)
            next[column] = row[column] ?? null;
          return next;
        }),
      };
    }
    return { t: "number", v: null };
  } catch (error) {
    errors.push(error instanceof Error ? error.message : "Node failed");
    return { t: "number", v: null };
  }
}

function routerOutlet(outlet: string, route: Evaluation["route"]): Signal {
  if (outlet === "index") return { t: "boolean", v: route.page === "index" };
  if (outlet === "detail") return { t: "boolean", v: route.page === "detail" };
  return { t: "string", v: route.agent };
}

function emptyMetrics(params: {
  timeSeries: boolean;
  dimension: string;
}): Signal {
  if (params.timeSeries) return { t: "series", points: [] };
  if (params.dimension) {
    return { t: "table", columns: [params.dimension, "value"], rows: [] };
  }
  return { t: "number", v: 0 };
}

function emptyQuery(request: QueryRequest): Signal {
  if (request.op === "metadataValues") return { t: "list", v: [] };
  return emptyMetrics(request);
}

function mergeSignals(a: Signal, b: Signal): Signal {
  if (a.t === "list" && b.t === "list") {
    const seen = new Set<string>();
    const values: string[] = [];
    for (const item of [...a.v, ...b.v]) {
      if (!item || seen.has(item) || values.length >= PATCH_LIMITS.maxList)
        continue;
      seen.add(item);
      values.push(item);
    }
    return { t: "list", v: values };
  }
  if (a.t === "series" && b.t === "series") {
    const totals = new Map<string, number>();
    for (const point of [...a.points, ...b.points]) {
      totals.set(point.t, (totals.get(point.t) ?? 0) + point.v);
    }
    return {
      t: "series",
      points: [...totals.entries()]
        .sort(([left], [right]) => (left < right ? -1 : 1))
        .map(([t, v]) => ({ t, v })),
    };
  }
  if (a.t === "number" && b.t === "number") {
    if (a.v === null || b.v === null) return { t: "number", v: null };
    return { t: "number", v: a.v + b.v };
  }
  if (a.t === "table" && b.t === "table") return mergeTables(a, b);
  return a;
}

function mergeTables(
  a: Extract<Signal, { t: "table" }>,
  b: Extract<Signal, { t: "table" }>,
): Signal {
  const columns = [...a.columns];
  for (const column of b.columns) {
    if (!columns.includes(column)) columns.push(column);
  }
  const key = columns[0];
  if (!key) return { t: "table", columns, rows: [] };
  const rows = new Map<string, Record<string, string | number | null>>();
  for (const row of [...a.rows, ...b.rows]) {
    const id = String(row[key] ?? "");
    const current = rows.get(id) ?? { [key]: row[key] ?? "" };
    for (const column of columns.slice(1)) {
      const next = row[column];
      const prev = current[column];
      if (typeof next === "number" || typeof prev === "number") {
        current[column] =
          (typeof prev === "number" ? prev : 0) +
          (typeof next === "number" ? next : 0);
      } else if (next !== undefined) current[column] = next;
    }
    rows.set(id, current);
  }
  return { t: "table", columns, rows: [...rows.values()] };
}

function bindingKey(binding: Binding) {
  return Object.entries(binding)
    .sort(([left], [right]) => (left < right ? -1 : 1))
    .map(([id, value]) => `${id}=${value}`)
    .join("&");
}

export function isVisual(type: NodeType) {
  return nodeRegistry[type].category === "visual";
}
