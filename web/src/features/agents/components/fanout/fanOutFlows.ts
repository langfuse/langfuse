import {
  FAN_OUT_MAX_ROWS,
  type FanOutLink,
  type FanOutNode,
} from "./fanOutLayout";

export type FanOutMeasure = "traces" | "runs";
/** What one trace shows: the agents it enters through and each caller and callee pair, once, with their runs. */
export type FanOutTrace = {
  inferred?: boolean;
  entries: Array<{ name: string; runs: number }>;
  pairs: Array<{ from: string; to: string; runs: number }>;
};
export type FanOutCounts = {
  entries: Array<{ name: string; count: number }>;
  calls: Array<{ from: string; to: string; count: number }>;
};
export type FanOutFlows = {
  nodes: FanOutNode[];
  links: FanOutLink[];
  /** What entered through an entry agent; shares are of this. */
  total: number;
  /** Agents in the chart, folded ones included. */
  agents: number;
  /** Calls back to an agent further up, left out of the bands. */
  loops: number;
};

const FAN_OUT_ENTRY_ID = "entry";
const LAST_COLUMN = 4;
const agentId = (name: string) => "agent:" + name;

const reachableFrom = (
  start: string,
  pairs: Array<{ from: string; to: string }>,
) => {
  const reached = new Set([start]);
  const queue = [start];
  for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
    for (const pair of pairs) {
      if (pair.from === next && !reached.has(pair.to)) {
        reached.add(pair.to);
        queue.push(pair.to);
      }
    }
  }
  return reached;
};

/** Traces, or runs, per entry agent and per caller and callee pair. With `startAt`, only the traces entering through it and what it reaches. */
export function countFanOutTraces(
  traces: FanOutTrace[],
  startAt: string | null,
  measure: FanOutMeasure = "traces",
): FanOutCounts & { traces: number } {
  const entries = new Map<string, number>();
  const calls = new Map<string, { from: string; to: string; count: number }>();
  let counted = 0;
  for (const trace of traces) {
    if (measure === "runs" && trace.inferred) continue;
    if (
      startAt !== null &&
      !trace.entries.some((entry) => entry.name === startAt)
    ) {
      continue;
    }
    counted++;
    const reached =
      startAt === null ? null : reachableFrom(startAt, trace.pairs);
    for (const entry of trace.entries) {
      if (startAt === null || entry.name === startAt) {
        entries.set(
          entry.name,
          (entries.get(entry.name) ?? 0) +
            (measure === "runs" ? entry.runs : 1),
        );
      }
    }
    const seen = new Set<string>();
    for (const pair of trace.pairs) {
      const key = JSON.stringify([pair.from, pair.to]);
      if (seen.has(key) || (reached !== null && !reached.has(pair.from))) {
        continue;
      }
      seen.add(key);
      const call = calls.get(key) ?? {
        from: pair.from,
        to: pair.to,
        count: 0,
      };
      call.count += measure === "runs" ? pair.runs : 1;
      calls.set(key, call);
    }
  }
  return {
    entries: [...entries].map(([name, count]) => ({ name, count })),
    calls: [...calls.values()],
    traces: counted,
  };
}

/** Counts without per-trace detail: agents nobody calls are the entries, each with what it sends on, at least 1. */
export function countsFromCalls(
  agents: string[],
  calls: FanOutCounts["calls"],
): FanOutCounts {
  const called = new Set(
    calls.filter((call) => call.from !== call.to).map((call) => call.to),
  );
  return {
    entries: agents
      .filter((name) => !called.has(name))
      .map((name) => ({
        name,
        count: Math.max(
          1,
          calls
            .filter((call) => call.from === name && call.to !== name)
            .reduce((sum, call) => sum + call.count, 0),
        ),
      })),
    calls,
  };
}

/**
 * One node per agent in the column of its longest call path from an entry agent, paths past the last
 * column ending there. A node is worth the larger of what reaches it and what it sends on. Calls back
 * up a path are counted and left out; calls inside the last column count for their agents and are not drawn.
 */
export function fanOutFlows(
  counts: FanOutCounts,
  {
    traceSample,
    measure = "traces",
    foldBelow = 0.02,
    maxRows = FAN_OUT_MAX_ROWS,
    order,
    entryName = "All traces",
  }: {
    traceSample?: FanOutTrace[];
    measure?: FanOutMeasure;
    /** Agents below this share of the total fold into one node per column, when a column has several. */
    foldBelow?: number;
    /** Rows a column holds; past it, its smallest agents fold as well. */
    maxRows?: number;
    /** Agent names in display order. Without it, largest first. */
    order?: string[];
    /** The entry node's label. */
    entryName?: string;
  } = {},
): FanOutFlows {
  const entered = new Map<string, number>();
  for (const entry of counts.entries) {
    entered.set(entry.name, (entered.get(entry.name) ?? 0) + entry.count);
  }
  const merged = new Map<string, { from: string; to: string; count: number }>();
  let loops = 0;
  for (const call of counts.calls) {
    if (call.from === call.to) {
      loops++;
      continue;
    }
    const key = JSON.stringify([call.from, call.to]);
    const known = merged.get(key);
    merged.set(key, { ...call, count: (known?.count ?? 0) + call.count });
  }
  const calls = [...merged.values()].sort((a, b) => b.count - a.count);
  const names = [
    ...new Set([
      ...entered.keys(),
      ...calls.flatMap((call) => [call.from, call.to]),
    ]),
  ];
  const sent = (name: string) =>
    calls
      .filter((call) => call.from === name)
      .reduce((sum, call) => sum + call.count, 0);

  // Walk the calls from the entry agents, busiest first: a call that returns to an agent still on the path is a loop.
  const state = new Map<string, "open" | "done">();
  const finished: string[] = [];
  const kept: typeof calls = [];
  const visit = (name: string) => {
    state.set(name, "open");
    for (const call of calls) {
      if (call.from !== name) {
        continue;
      }
      const seen = state.get(call.to);
      if (seen === "open") {
        loops++;
        continue;
      }
      kept.push(call);
      if (seen === undefined) {
        visit(call.to);
      }
    }
    state.set(name, "done");
    finished.push(name);
  };
  const called = new Set(calls.map((call) => call.to));
  const starts = [
    ...[...entered.keys()].sort(
      (a, b) => (entered.get(b) ?? 0) - (entered.get(a) ?? 0),
    ),
    ...names.filter((name) => !called.has(name)),
    ...names.toSorted((a, b) => sent(b) - sent(a)),
  ];
  for (const name of starts) {
    if (!state.has(name)) {
      visit(name);
    }
  }

  const column = new Map(names.map((name) => [name, 1]));
  for (const name of finished.toReversed()) {
    for (const call of kept) {
      if (call.from === name) {
        column.set(
          call.to,
          Math.max(column.get(call.to) ?? 1, (column.get(name) ?? 1) + 1),
        );
      }
    }
  }
  const columnOf = (name: string) =>
    Math.min(LAST_COLUMN, column.get(name) ?? 1);

  const value = new Map(
    names.map((name) => {
      const received =
        (entered.get(name) ?? 0) +
        kept
          .filter((call) => call.to === name)
          .reduce((sum, call) => sum + call.count, 0);
      const passed = kept
        .filter((call) => call.from === name)
        .reduce((sum, call) => sum + call.count, 0);
      return [name, Math.max(received, passed)];
    }),
  );
  const total = [...entered.values()].reduce((sum, count) => sum + count, 0);

  const folded = new Map<string, string>();
  const others: FanOutNode[] = [];
  for (let at = 1; at <= LAST_COLUMN; at++) {
    const inColumn = names
      .filter((name) => columnOf(name) === at)
      .toSorted((a, b) => (value.get(b) ?? 0) - (value.get(a) ?? 0));
    let small = inColumn.filter(
      (name) => (value.get(name) ?? 0) < foldBelow * total,
    );
    if (small.length < 2) {
      small = [];
    }
    const large = inColumn.filter((name) => !small.includes(name));
    if (large.length + Math.min(1, small.length) > maxRows) {
      small = [...large.slice(maxRows - 1), ...small];
    }
    if (small.length < 2) {
      continue;
    }
    const id = "other:" + at;
    small.forEach((name) => folded.set(name, id));
    others.push({
      id,
      name: small.length + " other agents",
      kind: "other",
      column: at,
      value: small.reduce((sum, name) => sum + (value.get(name) ?? 0), 0),
    });
  }

  const rank = new Map((order ?? []).map((name, index) => [name, index]));
  const agents: FanOutNode[] = names
    .filter((name) => !folded.has(name))
    .map((name) => ({
      id: agentId(name),
      name,
      kind: "agent" as const,
      column: columnOf(name),
      value: value.get(name) ?? 0,
    }))
    .sort(
      (a, b) =>
        (rank.get(a.name) ?? Infinity) - (rank.get(b.name) ?? Infinity) ||
        b.value - a.value ||
        a.name.localeCompare(b.name),
    );
  const nodes: FanOutNode[] = [
    ...(total > 0
      ? [
          {
            id: FAN_OUT_ENTRY_ID,
            name: entryName,
            kind: "entry" as const,
            column: 0,
            value: total,
          },
        ]
      : []),
    ...agents,
    ...others,
  ].sort((a, b) => a.column - b.column);

  const idOf = (name: string) => folded.get(name) ?? agentId(name);
  const links = new Map<string, FanOutLink>();
  const add = (source: string, target: string, count: number) => {
    const key = source + ">" + target;
    const known = links.get(key);
    links.set(key, { source, target, value: (known?.value ?? 0) + count });
  };
  for (const [name, count] of entered) {
    add(FAN_OUT_ENTRY_ID, idOf(name), count);
  }
  for (const call of kept) {
    if (columnOf(call.from) < columnOf(call.to)) {
      add(idOf(call.from), idOf(call.to), call.count);
    }
  }

  // Band widths must accommodate parallel calls. Labels count each trace only
  // once at a node or depth, even when it contains several entry agents.
  if (traceSample) {
    const byId = new Map(nodes.map((node) => [node.id, node]));
    const columns = new Map<number, number>();
    for (const trace of traceSample) {
      if (measure === "runs" && trace.inferred) continue;
      const visited = new Set<string>();
      const depths = new Set<number>();
      const visitNode = (id: string, runs: number) => {
        const node = byId.get(id);
        if (!node || (measure === "traces" && visited.has(id))) return;
        visited.add(id);
        const count = measure === "traces" ? 1 : runs;
        node.sampleCount = (node.sampleCount ?? 0) + count;
        if (measure === "runs" || !depths.has(node.column)) {
          columns.set(node.column, (columns.get(node.column) ?? 0) + count);
          depths.add(node.column);
        }
      };
      for (const entry of trace.entries) {
        visitNode(FAN_OUT_ENTRY_ID, entry.runs);
        visitNode(idOf(entry.name), entry.runs);
      }
      for (const pair of trace.pairs) {
        visitNode(idOf(pair.to), pair.runs);
        if (measure === "traces") visitNode(idOf(pair.from), 1);
      }
    }
    for (const node of nodes) {
      node.sampleCount = node.sampleCount ?? 0;
      node.columnCount = columns.get(node.column) ?? 0;
    }
  }

  return {
    nodes,
    links: [...links.values()],
    total,
    agents: names.length,
    loops,
  };
}
