/** Layout for the Sankey view: one column of agents per step of the call chain, ribbons stacked along each agent's bar. */

import { type VizAgent, type VizCall } from "./agentViz";

export type SankeyAgent = VizAgent & {
  /** Widths of the name and the count as drawn. */
  nameWidth: number;
  countWidth: number;
};
export type SankeyCall = VizCall & {
  /** Width of the call count as drawn. */
  labelWidth: number;
};
type SankeyRibbon = {
  key: string;
  from: string;
  to: string;
  count: number;
  /** A call back to an earlier column: it runs below the columns. */
  loop: boolean;
  d: string;
  width: number;
  /** The call count where the ribbon leaves the caller: left edge, centre line, width of its patch. `inside`: the ribbon holds it. */
  number: { x: number; y: number; width: number; inside: boolean };
};
type SankeyBand = {
  key: string;
  /** The agent the project feeds; null for the agents without calls, as one. */
  to: string | null;
  d: string;
  width: number;
};
export type SankeyLabel = {
  name: string;
  /** Top left corner of the label. */
  x: number;
  y: number;
  width: number;
};
type SankeyNode = SankeyLabel & {
  /** The bar sits under the label, at the same x. */
  barY: number;
  barHeight: number;
};
type Box = { x: number; y: number; width: number; height: number };
export type SankeyLayout = {
  width: number;
  height: number;
  project: Box | null;
  bands: SankeyBand[];
  nodes: SankeyNode[];
  ribbons: SankeyRibbon[];
  /** The panel of the agents without calls. */
  tray: Box | null;
  idle: SankeyLabel[];
};

export const SANKEY_PAD = 16;
export const SANKEY_BAR = 6;
export const SANKEY_LABEL_HEIGHT = 20;
export const SANKEY_NUMBER_HEIGHT = 14;
/** Room beside a call count inside its patch. */
export const SANKEY_NUMBER_PAD = 3;

const BAR = SANKEY_BAR;
const LABEL_HEIGHT = SANKEY_LABEL_HEIGHT;
const NUMBER_HEIGHT = SANKEY_NUMBER_HEIGHT;
/** Parts of a label: tile, gap, name, gap, count. */
const TILE = 20;
const TILE_GAP = 8;
const COUNT_GAP = 6;
/** From the top of a label to the top of its bar. */
const HEAD = LABEL_HEIGHT + 6;
/** Label tops sit on this grid, so labels side by side share a baseline. */
const GRID = 22;
const BAR_MIN = 4;
/** Tallest bar, and the most a single call is worth. */
const BAR_MAX = 72;
const UNIT_MAX = 4;
const RIBBON_MIN = 2;
/** Free space under a bar before the next label, around a lane, and between lanes. */
const NODE_GAP = 14;
const LANE_ROOM = 10;
const LANE_GAP = 2;
const LANE_APART = 5;
/** How far a call count reaches past a thin bar. */
const NUMBER_OVER = 6;
/** Free space after a label, and between call counts on one agent. */
const LABEL_PAD = 10;
const NUMBER_GAP = 5;
/** Shortest ribbon after its straight start. */
const STRAIGHT = 14;
/** Extra room per column when the box is wider than the drawing. */
const STRETCH_MAX = 72;
/** Calls back: gap between their lanes, room beside them, distance to the bar they enter, inner radius of a turn, gap above their lanes. */
const LEG_GAP = 3;
const LEG_PAD = 6;
const UP_INSET = 6;
const TURN = 4;
const CHANNEL_GAP = 12;
/** The project bar, the room to the first column, and its bands. */
const PROJECT = 6;
const FAN = { tight: 36, wide: 64 };
const BAND_MIN = 1.5;
const BAND_TIP = 4;
const GROUP_MAX = 40;
/** The panel of agents without calls. */
const TRAY_GAP = 20;
const TRAY_PAD = 12;
const TRAY_COLUMN_GAP = 24;
const TRAY_ROW_GAP = 8;
const TRAY_CORNER = 6;

type Edge = {
  call: SankeyCall;
  loop: boolean;
  width: number;
  /** Top of the ribbon below the top of the bar, at the caller and at the callee. */
  outAt: number;
  inAt: number;
  hops: Hop[];
  /** The call count: left edge from the left edge of the caller, width of its patch. */
  numberX: number;
  numberWidth: number;
  /** Calls back: centre lines of the way down, the way up, and the run below the columns. */
  downX: number;
  upX: number;
  laneY: number;
};
type Item = {
  /** Null on a lane: a ribbon on its way through a column. */
  agent: SankeyAgent | null;
  /** The ribbon of a lane. */
  edge: Edge | null;
  column: number;
  order: number;
  /** Top of the label, or of the lane. */
  y: number;
  /** Label and bar, or the width of the lane. */
  size: number;
  ins: Hop[];
  outs: Hop[];
  labelWidth: number;
  /** Where the call counts end, from the left edge. */
  numbersEnd: number;
  /** Calls back that leave and arrive here, outermost first. */
  loopsOut: Edge[];
  loopsIn: Edge[];
};
/** One column's worth of a ribbon. */
type Hop = { edge: Edge; from: Item; to: Item; run: number };
/** A label or a row of call counts that ribbons keep clear of. */
type Block = {
  right: number;
  top: number;
  bottom: number;
  owner: Item;
  numbers: boolean;
};

const round = (value: number) => Math.round(value * 100) / 100;
const clamp = (value: number, low: number, high: number) =>
  Math.min(high, Math.max(low, value));
const sum = (values: number[]) =>
  values.reduce((total, value) => total + value, 0);
const keyOf = (call: VizCall) => call.from + "\n" + call.to;

/** One call per caller and callee, without calls to itself or to agents that are not shown. */
export function mergeCalls(agents: VizAgent[], calls: VizCall[]): VizCall[] {
  const known = new Set(agents.map((agent) => agent.name));
  const merged = new Map<string, VizCall>();
  for (const call of calls) {
    if (
      call.from === call.to ||
      !known.has(call.from) ||
      !known.has(call.to) ||
      !(call.count > 0)
    ) {
      continue;
    }
    merged.set(keyOf(call), {
      from: call.from,
      to: call.to,
      count: (merged.get(keyOf(call))?.count ?? 0) + call.count,
    });
  }
  return [...merged.values()];
}

/** The agents in an order most calls follow, and the calls that run against it, kept light. */
function findLoops(names: string[], calls: SankeyCall[]) {
  const left = new Set(names);
  const head: string[] = [];
  const tail: string[] = [];
  const weight = (name: string, side: "from" | "to") =>
    sum(
      calls
        .filter(
          (call) =>
            call[side] === name && left.has(call.from) && left.has(call.to),
        )
        .map((call) => call.count),
    );
  while (left.size > 0) {
    for (let moved = true; moved;) {
      moved = false;
      for (const name of [...left]) {
        if (weight(name, "from") === 0) {
          left.delete(name);
          tail.unshift(name);
          moved = true;
        } else if (weight(name, "to") === 0) {
          left.delete(name);
          head.push(name);
          moved = true;
        }
      }
    }
    // Only loops are left: the agent that calls most and is called least goes first.
    let pick: string | null = null;
    let gain = -Infinity;
    for (const name of left) {
      const value = weight(name, "from") - weight(name, "to");
      if (value > gain) {
        gain = value;
        pick = name;
      }
    }
    if (pick !== null) {
      left.delete(pick);
      head.push(pick);
    }
  }
  const order = [...head, ...tail];
  const at = new Map(order.map((name, index) => [name, index]));
  return {
    order,
    loops: new Set(
      calls.filter((call) => (at.get(call.from) ?? 0) > (at.get(call.to) ?? 0)),
    ),
  };
}

const outOffset = (hop: Hop) =>
  (hop.from.agent ? HEAD + hop.edge.outAt : 0) + hop.edge.width / 2;
const inOffset = (hop: Hop) =>
  (hop.to.agent ? HEAD + hop.edge.inAt : 0) + hop.edge.width / 2;
const outY = (hop: Hop) => hop.from.y + outOffset(hop);
const inY = (hop: Hop) => hop.to.y + inOffset(hop);

/** Ribbons that cross between two neighbouring columns. */
function crossingsOf(hopsFrom: Hop[][]) {
  let total = 0;
  for (const hops of hopsFrom) {
    for (let i = 0; i < hops.length; i++) {
      for (let j = i + 1; j < hops.length; j++) {
        if (
          (hops[i].from.order - hops[j].from.order) *
            (hops[i].to.order - hops[j].to.order) <
          0
        ) {
          total++;
        }
      }
    }
  }
  return total;
}

/** Order within the columns: each item moves towards the items it is tied to, while that removes crossings. */
function orderColumns(columns: Item[][], hopsFrom: Hop[][]) {
  const renumber = (column: Item[]) => {
    column.forEach((item, index) => {
      item.order = index;
    });
  };
  const pull = (column: Item[], side: "ins" | "outs") => {
    const centre = new Map(
      column.map((item) => {
        const others = item[side].map((hop) =>
          side === "ins" ? hop.from.order : hop.to.order,
        );
        return [
          item,
          others.length > 0 ? sum(others) / others.length : item.order,
        ];
      }),
    );
    column.sort(
      (a, b) =>
        (centre.get(a) ?? 0) - (centre.get(b) ?? 0) || a.order - b.order,
    );
    renumber(column);
  };
  let best = columns.map((column) => [...column]);
  let fewest = crossingsOf(hopsFrom);
  const keep = () => {
    const count = crossingsOf(hopsFrom);
    if (count < fewest) {
      fewest = count;
      best = columns.map((column) => [...column]);
    }
  };
  for (let sweep = 0; sweep < 12 && fewest > 0; sweep++) {
    for (const column of columns.slice(1)) {
      pull(column, "ins");
    }
    keep();
    for (const column of columns.slice(0, -1).reverse()) {
      pull(column, "outs");
    }
    keep();
  }
  columns.forEach((column, index) => {
    column.splice(0, column.length, ...best[index]);
    renumber(column);
  });
  // Neighbours swap places while that removes a crossing.
  for (let improved = true, pass = 0; improved && pass < 20; pass++) {
    improved = false;
    for (const column of columns) {
      for (let index = 0; index + 1 < column.length; index++) {
        const [a, b] = [column[index], column[index + 1]];
        column[index] = b;
        column[index + 1] = a;
        renumber(column);
        const count = crossingsOf(hopsFrom);
        if (count < fewest) {
          fewest = count;
          improved = true;
        } else {
          column[index] = a;
          column[index + 1] = b;
          renumber(column);
        }
      }
    }
  }
}

const gapOf = (above: Item, below: Item) => {
  if (above.agent && below.agent) {
    return NODE_GAP;
  }
  if (above.agent || below.agent) {
    return LANE_ROOM;
  }
  return above.edge?.call.to === below.edge?.call.to ? LANE_GAP : LANE_APART;
};

/** Heights in a column: agents on the grid and clear of what is above them, lanes in the room between. */
function settle(column: Item[]) {
  let low = -Infinity;
  column.forEach((item, index) => {
    if (item.agent) {
      item.y = Math.max(
        Math.round(item.y / GRID) * GRID,
        Math.ceil(low / GRID) * GRID,
      );
      low = item.y;
    }
    const next = column[index + 1];
    if (next) {
      low += item.size + gapOf(item, next);
    }
  });
  let floor = -Infinity;
  column.forEach((item, index) => {
    if (!item.agent) {
      item.y = Math.max(item.y, floor);
    }
    const next = column[index + 1];
    if (next) {
      floor = item.y + item.size + gapOf(item, next);
    }
  });
  let ceiling = Infinity;
  for (let index = column.length - 1; index >= 0; index--) {
    const item = column[index];
    if (!item.agent) {
      item.y = Math.min(item.y, ceiling - item.size);
    }
    const before = column[index - 1];
    if (before) {
      ceiling = item.y - gapOf(before, item);
    }
  }
}

/** Heights: every item moves towards where its ribbons would run straight, thick ribbons first. */
function placeRows(columns: Item[][]) {
  const wish = (item: Item, ins: boolean, outs: boolean) => {
    let total = 0;
    let weight = 0;
    for (const hop of ins ? item.ins : []) {
      total += hop.edge.width * (outY(hop) - inOffset(hop));
      weight += hop.edge.width;
    }
    for (const hop of outs ? item.outs : []) {
      total += hop.edge.width * (inY(hop) - outOffset(hop));
      weight += hop.edge.width;
    }
    return weight > 0
      ? { y: total / weight, weight }
      : { y: item.y, weight: 0.001 };
  };
  // Least squares under the column's order and gaps: items that would overlap move as one.
  const place = (column: Item[], ins: boolean, outs: boolean) => {
    const offsets: number[] = [];
    const groups: Array<{ total: number; weight: number; count: number }> = [];
    let offset = 0;
    column.forEach((item, index) => {
      const { y, weight } = wish(item, ins, outs);
      offsets.push(offset);
      groups.push({ total: (y - offset) * weight, weight, count: 1 });
      const next = column[index + 1];
      offset += item.size + (next ? gapOf(item, next) : 0);
      while (groups.length > 1) {
        const last = groups[groups.length - 1];
        const before = groups[groups.length - 2];
        if (before.total / before.weight <= last.total / last.weight) {
          break;
        }
        groups.splice(groups.length - 2, 2, {
          total: before.total + last.total,
          weight: before.weight + last.weight,
          count: before.count + last.count,
        });
      }
    });
    let index = 0;
    for (const group of groups) {
      for (let step = 0; step < group.count; step++) {
        column[index].y = group.total / group.weight + offsets[index];
        index++;
      }
    }
    settle(column);
  };
  for (const column of columns) {
    let y = 0;
    column.forEach((item, index) => {
      item.y = y;
      const next = column[index + 1];
      y += item.size + (next ? gapOf(item, next) : 0);
    });
    settle(column);
  }
  const back = [...columns].reverse();
  for (let turn = 0; turn < 6; turn++) {
    columns.forEach((column) => place(column, true, false));
    back.forEach((column) => place(column, false, true));
  }
  for (let turn = 0; turn < 8; turn++) {
    columns.forEach((column) => place(column, true, true));
    back.forEach((column) => place(column, true, true));
  }
  const items = columns.flat();
  if (items.length === 0) {
    return;
  }
  const top = Math.min(...items.map((item) => item.y));
  const shift = Math.floor(top / GRID) * GRID;
  for (const item of items) {
    item.y -= shift;
  }
}

/** Room a ribbon needs to change height, from tight (0) to easy (1). */
const curveOf = (hop: Hop, t: number) => {
  const drop = Math.abs(inY(hop) - outY(hop));
  if (drop < 0.5) {
    return STRAIGHT;
  }
  const tight = clamp(0.2 * drop, Math.max(16, hop.edge.width + 6), 28);
  const wide = clamp(0.5 * drop, Math.max(28, hop.edge.width + 12), 72);
  return tight + (wide - tight) * t;
};

/** The agents without calls in rows, as many side by side as fit `room`. */
function layoutTray(agents: SankeyAgent[], widths: number[], room: number) {
  const columnsAt = (count: number) =>
    Array.from({ length: count }, (_, column) =>
      Math.max(0, ...widths.filter((_, index) => index % count === column)),
    );
  const widthAt = (count: number) =>
    sum(columnsAt(count)) + (count - 1) * TRAY_COLUMN_GAP;
  let count = agents.length;
  while (count > 1 && widthAt(count) > room) {
    count--;
  }
  const columns = columnsAt(count);
  const rows = Math.ceil(agents.length / count);
  return {
    width: widthAt(count) + 2 * TRAY_PAD,
    height: rows * LABEL_HEIGHT + (rows - 1) * TRAY_ROW_GAP + 2 * TRAY_PAD,
    labels: agents.map((agent, index) => ({
      name: agent.name,
      x:
        TRAY_PAD +
        sum(columns.slice(0, index % count)) +
        (index % count) * TRAY_COLUMN_GAP,
      y: TRAY_PAD + Math.floor(index / count) * (LABEL_HEIGHT + TRAY_ROW_GAP),
      width: widths[index],
    })),
  };
}

export function layoutSankey({
  agents,
  calls,
  width,
  project,
}: {
  agents: SankeyAgent[];
  /** One per caller and callee, as `mergeCalls` returns them. */
  calls: SankeyCall[];
  /** Room inside the padding of the box. */
  width: number;
  /** Draw the project as the entry of the agents nobody calls. */
  project: boolean;
}): SankeyLayout {
  const byName = new Map(agents.map((agent) => [agent.name, agent]));
  const labelWidthOf = (agent: SankeyAgent) =>
    TILE +
    TILE_GAP +
    agent.nameWidth +
    (agent.countWidth > 0 ? COUNT_GAP + agent.countWidth : 0);
  const used = calls.filter(
    (call) =>
      call.from !== call.to && byName.has(call.from) && byName.has(call.to),
  );
  const calling = new Set(used.flatMap((call) => [call.from, call.to]));
  const called = new Set(used.map((call) => call.to));
  const linked = agents.filter((agent) => calling.has(agent.name));
  const idle = agents.filter((agent) => !calling.has(agent.name));

  // Columns: one right of the deepest caller. Calls that run against the order are loops.
  const found = findLoops(
    linked.map((agent) => agent.name),
    used,
  );
  const columnOf = new Map<string, number>();
  for (const name of found.order) {
    columnOf.set(
      name,
      1 +
        Math.max(
          -1,
          ...used
            .filter((call) => call.to === name && !found.loops.has(call))
            .map((call) => columnOf.get(call.from) ?? 0),
        ),
    );
  }
  const at = (name: string) => columnOf.get(name) ?? 0;
  const edges: Edge[] = used.map((call) => ({
    call,
    loop: found.loops.has(call) && at(call.from) >= at(call.to),
    width: 0,
    outAt: 0,
    inAt: 0,
    hops: [],
    numberX: 0,
    numberWidth: 0,
    downX: 0,
    upX: 0,
    laneY: 0,
  }));

  const item = (
    column: number,
    agent: SankeyAgent | null,
    edge: Edge | null,
  ): Item => ({
    agent,
    edge,
    column,
    order: 0,
    y: 0,
    size: 0,
    ins: [],
    outs: [],
    labelWidth: agent ? labelWidthOf(agent) : 0,
    numbersEnd: 0,
    loopsOut: [],
    loopsIn: [],
  });
  const count =
    linked.length > 0 ? 1 + Math.max(...linked.map((a) => at(a.name))) : 0;
  const columns: Item[][] = Array.from({ length: count }, () => []);
  const hopsFrom: Hop[][] = columns.map(() => []);
  const nodeOf = new Map<string, Item>();
  for (const agent of linked) {
    const node = item(at(agent.name), agent, null);
    nodeOf.set(agent.name, node);
    columns[node.column].push(node);
  }
  const node = (name: string) => nodeOf.get(name) ?? item(0, null, null);
  // A ribbon that skips columns takes a lane through each.
  for (const edge of edges.filter((each) => !each.loop)) {
    let from = node(edge.call.from);
    const last = node(edge.call.to);
    for (let column = from.column + 1; column <= last.column; column++) {
      const to = column === last.column ? last : item(column, null, edge);
      if (to !== last) {
        columns[column].push(to);
      }
      const hop = { edge, from, to, run: 0 };
      edge.hops.push(hop);
      from.outs.push(hop);
      to.ins.push(hop);
      hopsFrom[from.column].push(hop);
      from = to;
    }
  }

  // Start order: each caller's agents follow it, busiest call first.
  const seen = new Set<Item>();
  const visit = (each: Item) => {
    if (seen.has(each)) {
      return;
    }
    seen.add(each);
    each.order = columns[each.column].filter((other) => seen.has(other)).length;
    for (const hop of [...each.outs].sort(
      (a, b) => b.edge.call.count - a.edge.call.count,
    )) {
      visit(hop.to);
    }
  };
  for (const column of columns) {
    column.forEach(visit);
  }
  for (const column of columns) {
    column.sort((a, b) => a.order - b.order);
  }
  orderColumns(columns, hopsFrom);

  // One scale for every ribbon; a bar is as tall as the larger side of its agent.
  const flowOf = (name: string, side: "from" | "to") =>
    sum(used.filter((call) => call[side] === name).map((call) => call.count));
  const busiest = Math.max(
    1,
    ...linked.map((agent) =>
      Math.max(flowOf(agent.name, "from"), flowOf(agent.name, "to")),
    ),
  );
  const unit = Math.min(UNIT_MAX, BAR_MAX / busiest);
  for (const edge of edges) {
    edge.width = Math.max(RIBBON_MIN, edge.call.count * unit);
  }
  // Loops, outermost first: the longer way back runs outside the shorter.
  const loops = edges
    .filter((edge) => edge.loop)
    .sort(
      (a, b) =>
        at(b.call.from) - at(b.call.to) - (at(a.call.from) - at(a.call.to)) ||
        at(b.call.from) - at(a.call.from) ||
        node(a.call.from).order - node(b.call.from).order ||
        node(a.call.to).order - node(b.call.to).order,
    );
  for (const loop of loops) {
    node(loop.call.from).loopsOut.push(loop);
    node(loop.call.to).loopsIn.push(loop);
  }
  for (const each of nodeOf.values()) {
    each.outs.sort((a, b) => a.to.order - b.to.order);
    each.ins.sort((a, b) => a.from.order - b.from.order);
    const leaving = [...each.outs.map((hop) => hop.edge), ...each.loopsOut];
    const arriving = [...each.ins.map((hop) => hop.edge), ...each.loopsIn];
    let out = 0;
    for (const edge of leaving) {
      edge.outAt = out;
      out += edge.width;
    }
    let into = 0;
    for (const edge of arriving) {
      edge.inAt = into;
      into += edge.width;
    }
    const bar = Math.max(BAR_MIN, out, into);
    each.size = HEAD + bar;
    // Call counts: under the name, side by side where the ribbons are too thin to stack them.
    const slots: Array<{ width: number; bottom: number; edges: Edge[] }> = [];
    for (const edge of leaving) {
      const y = edge.outAt + edge.width / 2;
      edge.numberWidth = edge.call.labelWidth + 2 * SANKEY_NUMBER_PAD;
      let slot = slots.find(
        (other) => y - NUMBER_HEIGHT / 2 >= other.bottom + 1,
      );
      if (!slot) {
        slot = { width: 0, bottom: 0, edges: [] };
        slots.push(slot);
      }
      slot.width = Math.max(slot.width, edge.numberWidth);
      slot.bottom = y + NUMBER_HEIGHT / 2;
      slot.edges.push(edge);
    }
    let x = TILE + TILE_GAP;
    for (const slot of slots) {
      for (const edge of slot.edges) {
        edge.numberX = x;
      }
      x += slot.width + NUMBER_GAP;
      each.numbersEnd = x - NUMBER_GAP;
    }
  }
  for (const lane of columns.flat()) {
    if (lane.edge) {
      lane.size = lane.edge.width;
    }
  }

  placeRows(columns);
  const everyItem = columns.flat();
  const bottom = Math.max(
    0,
    ...everyItem.map(
      (each) => each.y + each.size + (each.agent ? NUMBER_OVER : 0),
    ),
  );
  // Lanes of the loops below the columns, innermost on top.
  let channel = bottom;
  for (const loop of [...loops].reverse()) {
    channel += loop === loops[loops.length - 1] ? CHANNEL_GAP : LEG_GAP;
    loop.laneY = channel + loop.width / 2;
    channel += loop.width;
  }
  const loopOutY = (loop: Edge) =>
    node(loop.call.from).y + HEAD + loop.outAt + loop.width / 2;
  const loopInY = (loop: Edge) =>
    node(loop.call.to).y + HEAD + loop.inAt + loop.width / 2;
  const turnOf = (loop: Edge) => loop.width / 2 + TURN;

  /** Column positions. Ribbons run straight past the labels they would cross, then turn; a label may reach into later columns where nothing sits beside it. */
  const arrange = (t: number, stretch: number) => {
    const xs: number[] = [];
    const blocks: Block[] = [];
    const loopsInto = (column: number) =>
      loops.filter((loop) => at(loop.call.to) === column);
    const upRoom = (column: number) => {
      const ups = loopsInto(column);
      return ups.length > 0
        ? UP_INSET + sum(ups.map((loop) => loop.width + LEG_GAP))
        : 0;
    };
    const placeUps = (column: number) => {
      let x = xs[column] - UP_INSET;
      for (const loop of loopsInto(column).reverse()) {
        loop.upX = x - loop.width / 2;
        x -= loop.width + LEG_GAP;
      }
    };
    /** The ways down after a column, innermost first; returns where they end. */
    const placeDowns = (column: number) => {
      const downs = loops
        .filter((loop) => at(loop.call.from) === column)
        .reverse();
      let start = xs[column] + BAR;
      for (const loop of downs) {
        const from = node(loop.call.from);
        start = Math.max(
          start,
          xs[column] +
            loop.numberX +
            loop.numberWidth +
            2 +
            turnOf(loop) -
            loop.width / 2,
        );
        for (const block of blocks) {
          if (
            block.owner !== from &&
            block.top < loop.laneY &&
            block.bottom > loopOutY(loop)
          ) {
            start = Math.max(start, block.right + LEG_PAD - LABEL_PAD);
          }
        }
      }
      for (const loop of downs) {
        loop.downX = start + loop.width / 2;
        start += loop.width + LEG_GAP;
      }
      return downs.length > 0 ? start - LEG_GAP + LEG_PAD : -Infinity;
    };
    const fan = project
      ? PROJECT + FAN.tight + (FAN.wide - FAN.tight) * t + stretch
      : 0;
    xs[0] = Math.max(fan, (project ? PROJECT + LEG_PAD : 0) + upRoom(0));
    let right = 0;
    for (let column = 0; column < columns.length; column++) {
      if (column === 0) {
        placeUps(0);
      }
      for (const each of columns[column]) {
        if (!each.agent) {
          continue;
        }
        blocks.push({
          right: xs[column] + each.labelWidth + LABEL_PAD,
          top: each.y - 3,
          bottom: each.y + LABEL_HEIGHT + 3,
          owner: each,
          numbers: false,
        });
        right = Math.max(right, xs[column] + each.labelWidth);
        if (each.numbersEnd > 0) {
          blocks.push({
            right: xs[column] + each.numbersEnd + 4,
            top: each.y + HEAD - NUMBER_OVER - 1,
            bottom: each.y + each.size + NUMBER_OVER + 1,
            owner: each,
            numbers: true,
          });
        }
      }
      const hops = hopsFrom[column];
      for (const hop of hops) {
        const half = hop.edge.width / 2 + 1;
        const top = Math.min(outY(hop), inY(hop)) - half;
        const low = Math.max(outY(hop), inY(hop)) + half;
        hop.run =
          xs[column] +
          (hop.from.agent
            ? Math.max(BAR, hop.edge.numberX + hop.edge.numberWidth + 3)
            : 0);
        if (low - top < 2 * half + 0.5) {
          continue;
        }
        for (const block of blocks) {
          if (
            block.top < low &&
            block.bottom > top &&
            !(block.numbers && block.owner === hop.from)
          ) {
            hop.run = Math.max(hop.run, block.right);
          }
        }
      }
      // Ribbons that leave one above the other turn in order, so they do not cross twice.
      for (let changed = true, pass = 0; changed && pass < 24; pass++) {
        changed = false;
        for (const a of hops) {
          for (const b of hops) {
            if (!(outY(a) < outY(b) && inY(a) < inY(b))) {
              continue;
            }
            const half = (a.edge.width + b.edge.width) / 2;
            const down = inY(a) > outY(a) + 0.5 && inY(b) > outY(b) + 0.5;
            const up = inY(a) < outY(a) - 0.5 && inY(b) < outY(b) - 0.5;
            if (down && inY(a) + half > outY(b) && a.run < b.run) {
              a.run = b.run;
              changed = true;
            }
            if (up && inY(b) - half < outY(a) && b.run < a.run) {
              b.run = a.run;
              changed = true;
            }
          }
        }
      }
      const downEnd = placeDowns(column);
      right = Math.max(right, downEnd - LEG_PAD);
      if (column + 1 === columns.length) {
        break;
      }
      let x = Math.max(xs[column] + BAR + STRAIGHT, downEnd);
      for (const hop of hops) {
        x = Math.max(x, hop.run + curveOf(hop, t));
      }
      // The ways up into the next column stand right of the labels they pass.
      let legs = downEnd;
      for (const loop of loopsInto(column + 1)) {
        for (const block of blocks) {
          if (block.top < loop.laneY && block.bottom > loopInY(loop)) {
            legs = Math.max(legs, block.right + LEG_PAD - LABEL_PAD);
          }
        }
      }
      x = Math.max(x, legs + upRoom(column + 1));
      for (const each of columns[column + 1]) {
        const top = each.y - 3;
        const low = each.y + each.size + (each.agent ? NUMBER_OVER : 3);
        for (const block of blocks) {
          if (block.top < low && block.bottom > top) {
            x = Math.max(x, block.right);
          }
        }
      }
      xs[column + 1] = x + stretch;
      placeUps(column + 1);
    }
    return { xs, width: right };
  };

  // Curves get what the box has to spare; a drawing wider than the box keeps them tight and scrolls.
  const gaps = Math.max(0, columns.length - 1) + (project ? 1 : 0);
  let plan = arrange(1, 0);
  if (plan.width > width) {
    let low = 0;
    let high = 1;
    for (let step = 0; step < 12; step++) {
      const mid = (low + high) / 2;
      if (arrange(mid, 0).width <= width) {
        low = mid;
      } else {
        high = mid;
      }
    }
    plan = arrange(low, 0);
  } else if (gaps > 0 && columns.length > 0) {
    const stretch = Math.min(STRETCH_MAX, (width - plan.width) / gaps);
    plan = arrange(1, stretch);
  }
  const { xs } = plan;

  const ribbons: SankeyRibbon[] = edges.map((edge) => {
    const from = node(edge.call.from);
    const x0 = xs[from.column];
    const y0 = from.y + HEAD + edge.outAt + edge.width / 2;
    let d = `M${round(x0 + BAR)} ${round(y0)}`;
    if (edge.loop) {
      const to = node(edge.call.to);
      const y1 = loopInY(edge);
      const turn = Math.min(
        turnOf(edge),
        (edge.laneY - y0) / 2,
        (edge.laneY - y1) / 2,
      );
      const arc = `A${round(turn)} ${round(turn)} 0 0 1 `;
      d +=
        `H${round(edge.downX - turn)}${arc}${round(edge.downX)} ${round(y0 + turn)}` +
        `V${round(edge.laneY - turn)}${arc}${round(edge.downX - turn)} ${round(edge.laneY)}` +
        `H${round(edge.upX + turn)}${arc}${round(edge.upX)} ${round(edge.laneY - turn)}` +
        `V${round(y1 + turn)}${arc}${round(edge.upX + turn)} ${round(y1)}` +
        `H${round(xs[to.column])}`;
    }
    for (const hop of edge.hops) {
      const end = xs[hop.to.column];
      const [a, b] = [outY(hop), inY(hop)];
      if (Math.abs(b - a) < 0.5) {
        d += `H${round(end)}`;
        continue;
      }
      const start = Math.max(hop.run, xs[hop.from.column]);
      const mid = round((start + end) / 2);
      d += `H${round(start)}C${mid} ${round(a)} ${mid} ${round(b)} ${round(end)} ${round(b)}`;
    }
    return {
      key: keyOf(edge.call),
      from: edge.call.from,
      to: edge.call.to,
      count: edge.call.count,
      loop: edge.loop,
      d,
      width: round(edge.width),
      number: {
        x: round(x0 + edge.numberX),
        y: round(y0),
        width: edge.numberWidth,
        inside: edge.width >= NUMBER_HEIGHT + 2,
      },
    };
  });

  // The agents without calls share a panel under the columns.
  const left = columns.length > 0 ? xs[0] : 0;
  const start = project && columns.length === 0 ? PROJECT + FAN.wide : left;
  const tray =
    idle.length > 0
      ? layoutTray(
          idle,
          idle.map(labelWidthOf),
          Math.max(width, plan.width) - start - 2 * TRAY_PAD,
        )
      : null;
  const trayY = columns.length > 0 ? channel + TRAY_GAP : 0;
  const height = tray ? trayY + tray.height : channel;

  // The project feeds every agent nobody calls, by its volume over the period: another measure than the calls.
  const bands: SankeyBand[] = [];
  let bar: Box | null = null;
  if (project) {
    const roots = (columns[0] ?? []).filter(
      (each) => each.agent && !called.has(each.agent.name),
    );
    const volumeOf = (agent: SankeyAgent | null) =>
      Math.max(0, agent?.traces ?? 0);
    const group = sum(idle.map(volumeOf));
    const scale = Math.min(
      TILE / Math.max(1, ...roots.map((each) => volumeOf(each.agent))),
      tray
        ? Math.min(GROUP_MAX, tray.height - 2 * TRAY_CORNER) /
            Math.max(1, group)
        : Infinity,
    );
    const targets = [
      ...roots.map((each) => ({
        to: each.agent?.name ?? null,
        x: left - BAND_TIP,
        y: each.y + LABEL_HEIGHT / 2,
        width: Math.max(BAND_MIN, volumeOf(each.agent) * scale),
      })),
      ...(tray
        ? [
            {
              to: null,
              x: start + 1,
              y: trayY + tray.height / 2,
              width: Math.max(BAND_MIN, group * scale),
            },
          ]
        : []),
    ].sort((a, b) => a.y - b.y);
    const total = sum(targets.map((target) => target.width));
    if (targets.length > 0) {
      const centre =
        sum(targets.map((target) => target.y * target.width)) / total;
      const top = clamp(centre - total / 2, 0, Math.max(0, height - total));
      bar = { x: 0, y: round(top), width: PROJECT, height: round(total) };
      let y = top;
      for (const target of targets) {
        const from = y + target.width / 2;
        y += target.width;
        const mid = round((PROJECT + target.x) / 2);
        bands.push({
          key: target.to ?? "",
          to: target.to,
          width: round(target.width),
          d: `M${PROJECT} ${round(from)}C${mid} ${round(from)} ${mid} ${round(target.y)} ${round(target.x)} ${round(target.y)}`,
        });
      }
    }
  }

  return {
    width: Math.max(plan.width, tray ? start + tray.width : 0),
    height,
    project: bar,
    bands,
    nodes: everyItem.flatMap((each) =>
      each.agent
        ? [
            {
              name: each.agent.name,
              x: round(xs[each.column]),
              y: each.y,
              width: each.labelWidth,
              barY: each.y + HEAD,
              barHeight: round(each.size - HEAD),
            },
          ]
        : [],
    ),
    ribbons,
    tray: tray
      ? { x: start, y: trayY, width: tray.width, height: tray.height }
      : null,
    idle: tray
      ? tray.labels.map((label) => ({
          ...label,
          x: start + label.x,
          y: trayY + label.y,
        }))
      : [],
  };
}
