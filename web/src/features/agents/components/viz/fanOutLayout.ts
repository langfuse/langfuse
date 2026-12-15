/** Left-to-right layout for the fan out view: the project, then one column of agents per step of the call chain. */

import { groupByCalls, type VizAgent, type VizCall } from "./agentViz";

export type FanOutAgent = VizAgent & {
  /** Widths of the name and the trace count as drawn. */
  nameWidth: number;
  countWidth: number;
};
export type FanOutBand = {
  key: string;
  /** Caller, null for the project. */
  from: string | null;
  to: string;
  /** `return` runs against the reading direction: the call that closes a loop. */
  kind: "project" | "call" | "return";
  d: string;
  width: number;
  /** Arrow head at the called end of a return. */
  head: string | null;
};
export type FanOutLayout = {
  /** The drawing is shrunk by this much to fit the box. */
  scale: number;
  width: number;
  height: number;
  project: { x: number; y: number; width: number; height: number } | null;
  nodes: Array<{
    name: string;
    /** Left edge of the tile and centre line of the row. */
    x: number;
    y: number;
    /** Tile plus label. */
    width: number;
    countX: number;
    /** Fed by the project. */
    root: boolean;
  }>;
  bands: FanOutBand[];
};

export const FAN_OUT_PAD = 16;
export const FAN_OUT_TILE = 24;
export const FAN_OUT_CORNER = 4;
export const FAN_OUT_LABEL_GAP = 8;

const TILE = FAN_OUT_TILE;
const LABEL_GAP = FAN_OUT_LABEL_GAP;
const COUNT_GAP = 8;
/** Width of the project node. */
const TRUNK = 8;
/** Free space between a label and the bands that leave after it, and between a band and a tile. */
const PORT_GAP = 6;
const TIP = 3;
/** Room for the curves: project to the first column, and between columns. */
const GAP_FAN = { min: 48, pref: 72, max: 176 };
const GAP_COLUMN = { min: 24, pref: 40, max: 112 };
/** Step to the next column when every agent of a column drops its calls to the rows below. */
const INDENT = 40;
const PITCH_MIN = 30;
const PITCH_MAX = 44;
/** Text is never drawn smaller than the smallest text size. */
const SCALE_MIN = 12 / 14;
/** Widest and narrowest band from the project, by traces. */
const FAN_MAX = 20;
const FAN_MIN = 1.5;
/** Widest and narrowest band between agents, by calls. */
const CALL_MAX = 14;
const CALL_MIN = 1.5;
/** Bands that hang under a tile stay within its width; bands beside a row keep this much of the row free. */
const UNDER_MAX = 20;
const ROW_MARGIN = 8;
const UNDER_GAP = 2;
const LANE_GAP = 1;
/** Share of the height the project node may take. */
const TRUNK_SHARE = 0.5;
const HEAD = 6;

type Link = {
  call: VizCall;
  ret: boolean;
  /** Agents at the left and right end as drawn: a return is drawn from the agent it calls. */
  left: string;
  right: string;
  /** Follows the row layout: the busiest caller's band, or the return beside it. */
  paired: boolean;
  /** Leaves under the tile and drops to a row below; the others leave after the label. */
  hang: boolean;
  width: number;
  /** Lane positions: across the tile for a hanging band, down the row otherwise, and down the row it reaches. */
  x0: number;
  y0: number;
  y1: number;
  /** Row taken through each column between the two ends, and the lane position there. */
  via: number[];
  viaY: number[];
  /** Where the band enters the row of the agent it reaches, and from which side: above -1, below 1. */
  enterX: number;
  enterSide: number;
};
type Port = { name: string; at: "after" | "under" | "before"; lanes: Link[] };

const round = (value: number) => Math.round(value * 100) / 100;
const between = (gap: { min: number; pref: number; max: number }, t: number) =>
  t < 0
    ? gap.pref + (gap.pref - gap.min) * t
    : gap.pref + (gap.max - gap.pref) * t;
const stackOf = (widths: number[], gap: number) =>
  widths.reduce((sum, value) => sum + value, 0) +
  gap * Math.max(0, widths.length - 1);

/** Widths in proportion to volume, between `min` and `max`. `fill` says how full the fullest stack of them is; past 1 they shrink together. */
function scaleWidths(
  volumes: number[],
  min: number,
  max: number,
  fill: (widths: number[]) => number,
) {
  const top = Math.max(0, ...volumes);
  const at = (widest: number) =>
    volumes.map((volume) =>
      top > 0 ? Math.max(min, (Math.max(volume, 0) / top) * widest) : min,
    );
  let widest = max;
  for (let round = 0; round < 4; round++) {
    const full = fill(at(widest));
    if (full <= 1) {
      break;
    }
    widest = Math.max(min, widest / full);
  }
  return at(widest);
}

export function layoutFanOut({
  agents,
  calls,
  width,
  height,
}: {
  agents: FanOutAgent[];
  calls: VizCall[];
  /** Room inside the padding of the box. */
  width: number;
  height: number;
}): FanOutLayout {
  if (agents.length === 0) {
    return {
      scale: 1,
      width: 0,
      height: 0,
      project: null,
      nodes: [],
      bands: [],
    };
  }
  const byName = new Map(agents.map((agent) => [agent.name, agent]));

  // Connected agents first, then busiest first.
  const rank = new Map<string, number>();
  for (const group of groupByCalls(agents, calls)) {
    for (const agent of group) {
      rank.set(agent.name, rank.size);
    }
  }
  const rankOf = (name: string) => rank.get(name) ?? 0;
  const names = agents
    .map((agent) => agent.name)
    .sort((a, b) => rankOf(a) - rankOf(b));

  const merged = new Map<string, VizCall>();
  for (const call of calls) {
    if (
      call.from === call.to ||
      !byName.has(call.from) ||
      !byName.has(call.to)
    ) {
      continue;
    }
    const key = call.from + "\n" + call.to;
    merged.set(key, {
      from: call.from,
      to: call.to,
      count: (merged.get(key)?.count ?? 0) + call.count,
    });
  }
  const out = new Map<string, VizCall[]>(names.map((name) => [name, []]));
  const called = new Set<string>();
  for (const call of merged.values()) {
    out.get(call.from)?.push(call);
    called.add(call.to);
  }
  for (const list of out.values()) {
    list.sort((a, b) => b.count - a.count || rankOf(a.to) - rankOf(b.to));
  }

  // A call back to an agent that is still being walked closes a loop: it becomes a return and does not set columns.
  const state = new Map<string, "open" | "done">();
  const returns = new Set<VizCall>();
  const walk = (name: string) => {
    state.set(name, "open");
    for (const call of out.get(name) ?? []) {
      const seen = state.get(call.to);
      if (seen === "open") {
        returns.add(call);
      } else if (seen === undefined) {
        walk(call.to);
      }
    }
    state.set(name, "done");
  };
  for (const name of names) {
    if (!called.has(name) && !state.has(name)) {
      walk(name);
    }
  }
  for (const name of names) {
    if (!state.has(name)) {
      walk(name);
    }
  }

  // Column: one right of the deepest caller.
  const callers = new Map<string, VizCall[]>(names.map((name) => [name, []]));
  for (const call of merged.values()) {
    if (!returns.has(call)) {
      callers.get(call.to)?.push(call);
    }
  }
  const depth = new Map<string, number>();
  const depthOf = (name: string): number => {
    const known = depth.get(name);
    if (known !== undefined) {
      return known;
    }
    const value =
      Math.max(
        -1,
        ...(callers.get(name) ?? []).map((call) => depthOf(call.from)),
      ) + 1;
    depth.set(name, value);
    return value;
  };

  // Row: each agent hangs off its busiest caller in the column before. The busiest call of an agent stays in its row, the others drop to rows below.
  const children = new Map<string, VizCall[]>(names.map((name) => [name, []]));
  const tree = new Set<VizCall>();
  for (const name of names) {
    const lead = (callers.get(name) ?? [])
      .filter((call) => depthOf(call.from) === depthOf(name) - 1)
      .sort((a, b) => b.count - a.count || rankOf(a.from) - rankOf(b.from))[0];
    if (lead) {
      children.get(lead.from)?.push(lead);
      tree.add(lead);
    }
  }
  for (const list of children.values()) {
    list.sort((a, b) => b.count - a.count || rankOf(a.to) - rankOf(b.to));
  }
  const roots = names.filter((name) => depthOf(name) === 0);
  const columns = 1 + Math.max(...names.map(depthOf));

  const links: Link[] = [...merged.values()].map((call) => {
    const ret = returns.has(call);
    // A return runs beside the call it answers.
    const twin = ret ? merged.get(call.to + "\n" + call.from) : call;
    return {
      call,
      ret,
      left: ret ? call.to : call.from,
      right: ret ? call.from : call.to,
      paired: twin !== undefined && tree.has(twin),
      hang: false,
      width: 0,
      x0: 0,
      y0: 0,
      y1: 0,
      via: [],
      viaY: [],
      enterX: 0,
      enterSide: 0,
    };
  });
  const labelWidth = (agent: FanOutAgent) =>
    TILE +
    LABEL_GAP +
    agent.nameWidth +
    (agent.countWidth > 0 ? COUNT_GAP + agent.countWidth : 0);
  const widthOf = (name: string) => {
    const agent = byName.get(name);
    return agent ? labelWidth(agent) : 0;
  };

  /** Rows and column widths when the agents in `wrapped` drop below their caller instead of staying in its row. */
  const arrange = (wrapped: Set<string>) => {
    const row = new Map<string, number>();
    const place = (name: string, at: number): number => {
      row.set(name, at);
      let used = 0;
      (children.get(name) ?? []).forEach((call, i) => {
        if (i === 0 && wrapped.has(call.to)) {
          used = 1;
        }
        used += place(call.to, at + used);
      });
      return Math.max(1, used);
    };
    let rows = 0;
    for (const name of roots) {
      rows += place(name, rows);
    }
    const rowOf = (name: string) => row.get(name) ?? 0;
    const hangs = (link: Link) =>
      link.paired && rowOf(link.right) > rowOf(link.left);
    /** Per column, the widest label that bands leave after or curve past. */
    const reach = Array.from({ length: columns }, () => 0);
    const curves: Array<{ column: number; top: number; bottom: number }> = [];
    for (const link of links) {
      if (hangs(link)) {
        continue;
      }
      const from = depthOf(link.left);
      const to = depthOf(link.right);
      reach[from] = Math.max(reach[from], widthOf(link.left));
      const top = Math.min(rowOf(link.left), rowOf(link.right));
      const bottom = Math.max(rowOf(link.left), rowOf(link.right));
      for (let column = from; column < to && bottom > top; column++) {
        curves.push({ column, top, bottom });
      }
    }
    for (const name of names) {
      const column = depthOf(name);
      const at = rowOf(name);
      if (
        curves.some(
          (curve) =>
            curve.column === column && curve.top <= at && at <= curve.bottom,
        )
      ) {
        reach[column] = Math.max(reach[column], widthOf(name));
      }
    }
    const columnsAt = (t: number) => {
      const xs = [TRUNK + between(GAP_FAN, t)];
      for (let column = 1; column < columns; column++) {
        xs.push(
          xs[column - 1] +
            (reach[column - 1] > 0
              ? reach[column - 1] + between(GAP_COLUMN, t)
              : INDENT),
        );
      }
      return xs;
    };
    const widthAt = (t: number) => {
      const xs = columnsAt(t);
      return Math.max(
        ...names.map((name) => xs[depthOf(name)] + widthOf(name)),
      );
    };
    // Shrink to fit, down to the smallest text size. Rows that have to scroll anyway do not shrink the text.
    const fitHeight = height / (rows * PITCH_MIN);
    const scale = Math.max(
      SCALE_MIN,
      Math.min(1, width / widthAt(0), fitHeight < SCALE_MIN ? 1 : fitHeight),
    );
    return {
      wrapped,
      rows,
      rowOf,
      hangs,
      reach,
      columnsAt,
      widthAt,
      scale,
      overX: Math.max(0, widthAt(-1) * scale - width),
      overY: Math.max(0, rows * PITCH_MIN * scale - height),
    };
  };
  type Plan = ReturnType<typeof arrange>;
  /** Larger text first, then less to scroll sideways, then less to scroll down. */
  const gain = (a: Plan, b: Plan) => {
    if (Math.abs(a.scale - b.scale) > 0.001) {
      return a.scale - b.scale;
    }
    if (Math.abs(a.overX - b.overX) > 0.5) {
      return b.overX - a.overX;
    }
    return Math.abs(a.overY - b.overY) > 0.5 ? b.overY - a.overY : 0;
  };

  // A chain too long for the box wraps: one agent at a time drops below its caller, while that helps.
  let plan = arrange(new Set());
  while (plan.scale < 1 || plan.overX > 0) {
    let next: Plan | null = null;
    for (const list of children.values()) {
      const first = list[0];
      if (!first || plan.wrapped.has(first.to)) {
        continue;
      }
      const trial = arrange(new Set([...plan.wrapped, first.to]));
      if (
        next === null ||
        gain(trial, next) > 0 ||
        (gain(trial, next) === 0 && trial.widthAt(0) < next.widthAt(0))
      ) {
        next = trial;
      }
    }
    if (next === null || gain(next, plan) <= 0) {
      break;
    }
    plan = next;
  }
  const { rows, rowOf, reach, scale } = plan;
  for (const link of links) {
    link.hang = plan.hangs(link);
  }

  // Give the curves the room that is left.
  const room = width / scale + 0.01;
  let t = 1;
  if (plan.widthAt(1) > room) {
    let low = -1;
    let high = 1;
    for (let step = 0; step < 24; step++) {
      const mid = (low + high) / 2;
      if (plan.widthAt(mid) <= room) {
        low = mid;
      } else {
        high = mid;
      }
    }
    t = low;
  }
  const xs = plan.columnsAt(t);
  const fitted = Math.min(
    PITCH_MAX,
    Math.max(PITCH_MIN, height / scale / rows),
  );
  const pitch = scale === 1 ? Math.floor(fitted) : fitted;
  const xOf = (name: string) => xs[depthOf(name)];
  const yOf = (name: string) => (rowOf(name) + 0.5) * pitch;
  /** Where the curves between a column and the next start and end. */
  const gapStart = (column: number) =>
    xs[column] + (reach[column] > 0 ? reach[column] : TILE) + PORT_GAP;
  const gapEnd = (column: number) => xs[column + 1] - TIP;

  // A band that skips columns passes them in a row that is free there, as close to the row it is headed for as it gets.
  const inRow = new Map<number, string[]>();
  for (const name of names) {
    inRow.set(rowOf(name), [...(inRow.get(rowOf(name)) ?? []), name]);
  }
  const taken = (at: number, column: number) =>
    (inRow.get(at) ?? []).some(
      (name) =>
        depthOf(name) <= column &&
        xOf(name) + widthOf(name) + PORT_GAP > xs[column] - TIP,
    );
  const cell = (at: number, column: number) => at + ":" + column;
  /** Cells kept for the bands into one agent: the free stretch of its row before it. */
  const kept = new Map<string, string>();
  for (const link of links) {
    if (link.hang) {
      kept.set(cell(rowOf(link.right), depthOf(link.left)), link.right);
    } else if (depthOf(link.right) - depthOf(link.left) > 1) {
      for (
        let column = depthOf(link.right) - 1;
        column >= 0 && !taken(rowOf(link.right), column);
        column--
      ) {
        kept.set(cell(rowOf(link.right), column), link.right);
      }
    }
  }
  const passing = new Map<string, Link[]>();
  for (const link of links) {
    if (link.hang) {
      link.enterSide = -1;
      link.enterX = xOf(link.left) + TILE / 2;
      continue;
    }
    const from = depthOf(link.left);
    const to = depthOf(link.right);
    const goal = rowOf(link.right);
    let last = rowOf(link.left);
    for (let column = from + 1; column < to; column++) {
      let best = goal;
      let cost = Infinity;
      for (let at = 0; at < rows; at++) {
        const holder = kept.get(cell(at, column));
        if (
          taken(at, column) ||
          (holder !== undefined && holder !== link.right)
        ) {
          continue;
        }
        const value = Math.abs(at - goal) * rows + Math.abs(at - last);
        if (value < cost) {
          cost = value;
          best = at;
        }
      }
      link.via.push(best);
      last = best;
    }
    let join = to;
    while (join > from + 1 && link.via[join - from - 2] === goal) {
      join--;
    }
    for (let column = from + 1; column < join; column++) {
      const key = cell(link.via[column - from - 1], column);
      passing.set(key, [...(passing.get(key) ?? []), link]);
    }
    const before =
      join > from + 1 ? link.via[join - from - 2] : rowOf(link.left);
    link.enterSide = Math.sign(before - goal);
    link.enterX = gapStart(join - 1);
  }
  const hop = (link: Link) => link.via[0] ?? rowOf(link.right);

  const ports: Port[] = names.flatMap((name) => [
    {
      name,
      at: "after" as const,
      lanes: links
        .filter((link) => link.left === name && !link.hang)
        .sort(
          (a, b) =>
            hop(a) - hop(b) ||
            rowOf(a.right) - rowOf(b.right) ||
            depthOf(a.right) - depthOf(b.right) ||
            Number(a.ret) - Number(b.ret),
        ),
    },
    {
      name,
      at: "under" as const,
      // The lowest row leaves at the far left, so hanging bands do not cross.
      lanes: links
        .filter((link) => link.left === name && link.hang)
        .sort(
          (a, b) =>
            rowOf(b.right) - rowOf(a.right) || Number(b.ret) - Number(a.ret),
        ),
    },
    {
      name,
      at: "before" as const,
      // A band that enters the row later lies outside the ones already in it, so they do not cross.
      lanes: links
        .filter((link) => link.right === name)
        .sort(
          (a, b) =>
            a.enterSide - b.enterSide ||
            (a.enterSide < 0 ? b.enterX - a.enterX : a.enterX - b.enterX) ||
            rowOf(a.left) - rowOf(b.left) ||
            Number(a.ret) - Number(b.ret),
        ),
    },
  ]);
  const gapOf = (port: Port) => (port.at === "under" ? UNDER_GAP : LANE_GAP);
  const callWidths = scaleWidths(
    links.map((link) => link.call.count),
    CALL_MIN,
    CALL_MAX,
    (widths) => {
      const laneWidth = new Map(links.map((link, i) => [link, widths[i]]));
      return Math.max(
        0,
        ...ports.map(
          (port) =>
            stackOf(
              port.lanes.map((link) => laneWidth.get(link) ?? 0),
              gapOf(port),
            ) / (port.at === "under" ? UNDER_MAX : pitch - ROW_MARGIN),
        ),
      );
    },
  );
  links.forEach((link, i) => {
    link.width = callWidths[i];
  });

  // Bands on one side of an agent sit side by side; the one that stays in the row runs on its centre line.
  for (const port of ports) {
    if (port.lanes.length === 0) {
      continue;
    }
    const gap = gapOf(port);
    const total = stackOf(
      port.lanes.map((link) => link.width),
      gap,
    );
    if (port.at === "under") {
      let left = xOf(port.name) + TILE / 2 - total / 2;
      for (const link of port.lanes) {
        link.x0 = left + link.width / 2;
        left += link.width + gap;
      }
      continue;
    }
    const y = yOf(port.name);
    const straight = port.lanes.findIndex(
      (link) =>
        !link.ret &&
        (port.at === "after"
          ? hop(link) === rowOf(port.name)
          : link.enterSide === 0),
    );
    let top = y - total / 2;
    if (straight >= 0) {
      top =
        y -
        port.lanes[straight].width / 2 -
        port.lanes
          .slice(0, straight)
          .reduce((sum, link) => sum + link.width + gap, 0);
    }
    for (const link of port.lanes) {
      if (port.at === "after") {
        link.y0 = top + link.width / 2;
      } else {
        link.y1 = top + link.width / 2;
      }
      top += link.width + gap;
    }
  }
  for (const [key, lanes] of passing) {
    const at = Number(key.split(":")[0]);
    const column = Number(key.split(":")[1]);
    let top =
      (at + 0.5) * pitch -
      stackOf(
        lanes.map((link) => link.width),
        LANE_GAP,
      ) /
        2;
    for (const link of [...lanes].sort(
      (a, b) =>
        rowOf(a.left) - rowOf(b.left) || rowOf(a.right) - rowOf(b.right),
    )) {
      link.viaY[column - depthOf(link.left) - 1] = top + link.width / 2;
      top += link.width + LANE_GAP;
    }
  }

  const bands: FanOutBand[] = links.map((link) => {
    const end = xOf(link.right) - TIP;
    const half = Math.max(2.5, link.width / 2 + 1.5);
    const band = {
      key: link.call.from + "\n" + link.call.to,
      from: link.call.from,
      to: link.call.to,
      kind: link.ret ? ("return" as const) : ("call" as const),
      width: round(link.width),
    };
    if (link.hang) {
      const top = yOf(link.left) + TILE / 2 + TIP;
      const from = link.ret ? top + HEAD - 1 : top;
      const mid = (link.x0 + end) / 2;
      return {
        ...band,
        d: `M${round(link.x0)} ${round(from)}C${round(link.x0)} ${round(link.y1)} ${round(mid)} ${round(link.y1)} ${round(end)} ${round(link.y1)}`,
        head: link.ret
          ? `M${round(link.x0)} ${round(top - 1)}L${round(link.x0 - half)} ${round(top - 1 + HEAD)}H${round(link.x0 + half)}Z`
          : null,
      };
    }
    const first = depthOf(link.left);
    const last = depthOf(link.right);
    const start = xs[first] + widthOf(link.left) + PORT_GAP;
    const from = link.ret ? start + HEAD - 1 : start;
    let x = Math.max(from, gapStart(first));
    let y = link.y0;
    let d = `M${round(from)} ${round(y)}` + (x > from ? `H${round(x)}` : "");
    for (let column = first; column < last; column++) {
      // In the row it is headed for, the band already runs in its lane.
      const next =
        column + 1 === last ? link.y1 : (link.viaY[column - first] ?? link.y1);
      const to = gapEnd(column);
      const mid = (x + to) / 2;
      d += `C${round(mid)} ${round(y)} ${round(mid)} ${round(next)} ${round(to)} ${round(next)}`;
      y = next;
      if (column + 1 < last) {
        x = Math.max(to, gapStart(column + 1));
        d += `H${round(x)}`;
      }
    }
    return {
      ...band,
      d,
      head: link.ret
        ? `M${round(start)} ${round(link.y0)}L${round(start + HEAD)} ${round(link.y0 - half)}V${round(link.y0 + half)}Z`
        : null,
    };
  });

  // The project node sits where its volume goes.
  const contentHeight = rows * pitch;
  const fanWidths = scaleWidths(
    roots.map((name) => byName.get(name)?.traces ?? 0),
    FAN_MIN,
    FAN_MAX,
    (widths) => stackOf(widths, LANE_GAP) / (TRUNK_SHARE * contentHeight),
  );
  const trunkHeight = stackOf(fanWidths, LANE_GAP);
  const weight = fanWidths.reduce((sum, value) => sum + value, 0);
  const centre =
    roots.reduce((sum, name, i) => sum + fanWidths[i] * yOf(name), 0) / weight;
  const trunkTop = Math.max(
    0,
    Math.min(contentHeight - trunkHeight, centre - trunkHeight / 2),
  );
  let lane = trunkTop;
  roots.forEach((name, i) => {
    const y0 = lane + fanWidths[i] / 2;
    lane += fanWidths[i] + LANE_GAP;
    const end = xs[0] - TIP;
    const mid = (TRUNK + end) / 2;
    bands.push({
      key: "\n" + name,
      from: null,
      to: name,
      kind: "project",
      width: round(fanWidths[i]),
      d: `M${TRUNK} ${round(y0)}C${round(mid)} ${round(y0)} ${round(mid)} ${round(yOf(name))} ${round(end)} ${round(yOf(name))}`,
      head: null,
    });
  });

  return {
    scale,
    width: plan.widthAt(t),
    height: contentHeight,
    project: {
      x: 0,
      y: round(trunkTop),
      width: TRUNK,
      height: round(trunkHeight),
    },
    nodes: names.map((name) => {
      const agent = byName.get(name);
      const x = round(xOf(name));
      return {
        name,
        x,
        y: round(yOf(name)),
        width: widthOf(name),
        countX:
          x + TILE + LABEL_GAP + (agent ? agent.nameWidth : 0) + COUNT_GAP,
        root: depthOf(name) === 0,
      };
    }),
    bands,
  };
}
