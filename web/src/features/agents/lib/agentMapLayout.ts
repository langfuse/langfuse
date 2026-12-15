/** Top-down layout for the agent map: callers above, the agents they call below. */

export type AgentMapAgent = {
  name: string;
  /** Widths of the name and the trace count as drawn. */
  nameWidth: number;
  countWidth: number;
};
export type AgentMapCall = {
  from: string;
  to: string;
  calls: number;
  /** Width of the call count as drawn. */
  labelWidth: number;
};
export type AgentMapLayout = {
  width: number;
  height: number;
  /** Panel behind the agents without calls. */
  tray: { x: number; y: number; width: number; height: number } | null;
  nodes: Array<{
    name: string;
    x: number;
    y: number;
    /** Tile plus label, for the pointer target. */
    width: number;
    countX: number;
  }>;
  /** Heaviest first, so lighter edges draw on top. */
  edges: Array<{
    from: string;
    to: string;
    calls: number;
    band: string;
    bandWidth: number;
    line: string;
    head: string;
    label: { x: number; y: number; width: number };
  }>;
};

export const AGENT_MAP_PAD = 16;
/** Half the side of a node tile. */
export const AGENT_MAP_RADIUS = 12;
export const AGENT_MAP_CORNER = 4;
export const AGENT_MAP_LABEL_GAP = 8;
export const AGENT_MAP_PATCH_HEIGHT = 18;

const PAD = AGENT_MAP_PAD;
const R = AGENT_MAP_RADIUS;
const CORNER = AGENT_MAP_CORNER;
const LABEL_GAP = AGENT_MAP_LABEL_GAP;
const PATCH_H = AGENT_MAP_PATCH_HEIGHT;
const COUNT_GAP = 8;
const NODE_GAP = 32;
/** Half width kept free where an edge passes through a layer. */
const LANE = 12;
const LANE_GAP = 16;
/** Band width of the busiest edge, and the narrowest band drawn. */
const BAND_MAX = 18;
const BAND_MIN = 2;
const HEAD = 8;
const HEAD_W = 6;
const TIP = 2;
/** Degrees between edges on one side of a tile, and the widest fan. */
const FAN_STEP = 30;
const FAN_MAX = 72;
const LEAN_MAX = 20;
/** Extra bulge of a return edge, away from its forward twin. */
const BOW = 16;
const MIN_LAYER_GAP = 72;
const MAX_LAYER_GAP = 160;
const GROUP_GAP_MAX = 160;
const TRAY_PAD = 12;
const TRAY_ROW_GAP = 12;
const TRAY_GAP = 24;
/** The top left corner stays free for the zoom buttons. */
const TOOLBAR = { width: 100, height: 44 };
const LABEL_SPOTS = [0.5, 0.42, 0.58, 0.34, 0.66, 0.26, 0.74];

type Point = { x: number; y: number };
type Box = { x0: number; x1: number; y0: number; y1: number };
/** An agent, or a lane (agent null) where an edge passes through a layer. */
type Slot = {
  agent: AgentMapAgent | null;
  rank: number;
  left: number;
  right: number;
  x: number;
  y: number;
  layer: number;
  nbrs: Slot[];
  parent: Slot | null;
};
type Vertex = {
  agent: AgentMapAgent;
  slot: Slot;
  mark: 0 | 1 | 2;
  depth: number | null;
  out: Link[];
  linked: boolean;
};
type Link = {
  index: number;
  call: AgentMapCall;
  from: Vertex;
  to: Vertex;
  /** Points back up: the lighter half of a two-way pair, or the edge closing a loop. */
  ret: boolean;
  twin: Link | null;
  top: Vertex;
  bottom: Vertex;
  chain: Slot[];
  angleTop: number;
  angleBottom: number;
  pts: Point[];
  len: number[];
  line: string;
  band: string;
  head: string;
  spot: { x: number; y: number; width: number };
};
type Step = { a: Slot; b: Slot; link: Link };

const gapOf = (a: Slot, b: Slot) => (a.agent && b.agent ? NODE_GAP : LANE_GAP);
const extent = (slots: Slot[]) => ({
  lo: Math.min(...slots.map((slot) => slot.x - slot.left)),
  hi: Math.max(...slots.map((slot) => slot.x + slot.right)),
});
const rootOf = (slot: Slot) => {
  let root = slot;
  while (root.parent) {
    root = root.parent;
  }
  return root;
};

/** One ordered row as close to the wanted x values as the minimum gaps allow. */
function settle(
  row: Slot[],
  want: number[],
  weight: number[],
  lo: number,
  hi: number,
) {
  const offset = row.map(() => 0);
  for (let i = 1; i < row.length; i++) {
    offset[i] =
      offset[i - 1] +
      row[i - 1].right +
      gapOf(row[i - 1], row[i]) +
      row[i].left;
  }
  const blocks: Array<{ sum: number; weight: number; size: number }> = [];
  for (let i = 0; i < row.length; i++) {
    let block = {
      sum: (want[i] - offset[i]) * weight[i],
      weight: weight[i],
      size: 1,
    };
    while (blocks.length > 0) {
      const last = blocks[blocks.length - 1];
      if (last.sum / last.weight < block.sum / block.weight) {
        break;
      }
      blocks.pop();
      block = {
        sum: last.sum + block.sum,
        weight: last.weight + block.weight,
        size: last.size + block.size,
      };
    }
    blocks.push(block);
  }
  const min = lo + row[0].left;
  const max = hi - row[row.length - 1].right - offset[row.length - 1];
  let index = 0;
  for (const block of blocks) {
    const start = Math.max(min, Math.min(max, block.sum / block.weight));
    for (let k = 0; k < block.size; k++) {
      row[index].x = start + offset[index];
      index++;
    }
  }
}

/** Pulls every slot towards the mean x of the slots it shares an edge with. */
function relax(rows: Slot[][], lo: number, hi: number, rounds: number) {
  for (let round = 0; round < rounds; round++) {
    for (const row of round % 2 === 1 ? [...rows].reverse() : rows) {
      const want = row.map((slot) =>
        slot.nbrs.length > 0
          ? slot.nbrs.reduce((sum, other) => sum + other.x, 0) /
            slot.nbrs.length
          : slot.x,
      );
      const weight = row.map((slot) => Math.max(slot.nbrs.length, 0.001));
      settle(row, want, weight, lo, hi);
    }
  }
}

/** Rows packed at the minimum gaps, each centred on 0. */
function pack(rows: Slot[][]) {
  for (const row of rows) {
    let x = 0;
    row.forEach((slot, i) => {
      if (i > 0) {
        x += row[i - 1].right + gapOf(row[i - 1], slot) + slot.left;
      }
      slot.x = x;
    });
    const last = row[row.length - 1];
    const mid = (row[0].x - row[0].left + last.x + last.right) / 2;
    for (const slot of row) {
      slot.x -= mid;
    }
  }
}

function permutations<T>(items: T[]): T[][] {
  if (items.length < 2) {
    return [items.slice()];
  }
  return items.flatMap((item, i) =>
    permutations([...items.slice(0, i), ...items.slice(i + 1)]).map((rest) => [
      item,
      ...rest,
    ]),
  );
}

const factorial = (n: number): number => (n < 2 ? 1 : n * factorial(n - 1));

/** Row orders with the fewest crossings: every order for small graphs, barycentre sweeps for large ones. */
function rowOrders(rows: Slot[][], steps: Step[][]): Slot[][][] {
  const crossings = (gap: number, upper: Slot[], lower: Slot[]) => {
    const above = new Map(upper.map((slot, i) => [slot, i]));
    const below = new Map(lower.map((slot, i) => [slot, i]));
    const list = steps[gap];
    let count = 0;
    for (let p = 0; p < list.length; p++) {
      for (let q = p + 1; q < list.length; q++) {
        const top = (above.get(list[p].a) ?? 0) - (above.get(list[q].a) ?? 0);
        const bottom =
          (below.get(list[p].b) ?? 0) - (below.get(list[q].b) ?? 0);
        if (top * bottom < 0) {
          count++;
        }
      }
    }
    return count;
  };
  const combinations = rows.reduce(
    (product, row) => product * factorial(row.length),
    1,
  );
  if (combinations <= 60000) {
    const options = rows.map(permutations);
    let best = Infinity;
    let found: Slot[][][] = [];
    const current: Slot[][] = [];
    const search = (i: number, count: number) => {
      if (count > best) {
        return;
      }
      if (i === rows.length) {
        if (count < best) {
          best = count;
          found = [];
        }
        if (found.length < 400) {
          found.push(current.slice());
        }
        return;
      }
      for (const option of options[i]) {
        current[i] = option;
        search(
          i + 1,
          i > 0 ? count + crossings(i - 1, current[i - 1], option) : 0,
        );
      }
    };
    search(0, 0);
    return found;
  }
  const current = rows.map((row) => row.slice());
  const total = () =>
    steps.reduce(
      (sum, _, i) => sum + crossings(i, current[i], current[i + 1]),
      0,
    );
  let best = { count: total(), rows: current.map((row) => row.slice()) };
  for (let sweep = 0; sweep < 24; sweep++) {
    const down = sweep % 2 === 0;
    for (let k = 1; k < current.length; k++) {
      const i = down ? k : current.length - 1 - k;
      const reference = current[down ? i - 1 : i + 1];
      const list = steps[down ? i - 1 : i];
      const position = new Map(reference.map((slot, j) => [slot, j]));
      const centre = new Map(
        current[i].map((slot, j) => {
          const linked = list
            .filter((step) => (down ? step.b : step.a) === slot)
            .map((step) => position.get(down ? step.a : step.b) ?? 0);
          return [
            slot,
            linked.length > 0
              ? linked.reduce((sum, value) => sum + value, 0) / linked.length
              : j,
          ];
        }),
      );
      current[i].sort((p, q) => (centre.get(p) ?? 0) - (centre.get(q) ?? 0));
    }
    const count = total();
    if (count < best.count) {
      best = { count, rows: current.map((row) => row.slice()) };
    }
  }
  return [best.rows];
}

const round2 = (value: number) => Math.round(value * 100) / 100;

/** From a tile's centre to its edge, along a unit direction. */
function rim(direction: Point): number {
  const dx = Math.abs(direction.x);
  const dy = Math.abs(direction.y);
  const flat = R / Math.max(dx, dy);
  const inner = R - CORNER;
  if (Math.min(dx, dy) * flat <= inner) {
    return flat;
  }
  const along = (dx + dy) * inner;
  return along + Math.sqrt(along * along - 2 * inner * inner + CORNER * CORNER);
}
const pt = (point: Point) => round2(point.x) + " " + round2(point.y);

/**
 * `agents` in display order (busiest first). Calls between unknown or identical names are ignored.
 * `width` and `height` are the inner size of the map's box.
 */
export function layoutAgentMap({
  agents,
  calls,
  width,
  height,
}: {
  agents: AgentMapAgent[];
  calls: AgentMapCall[];
  width: number;
  height: number;
}): AgentMapLayout {
  const W = Math.max(320, Math.floor(width) - 2 * PAD);
  const H = Math.max(240, Math.floor(height) - 2 * PAD);

  // A node takes its tile plus the label to its right.
  const vertices = agents.map((agent, rank): Vertex => ({
    agent,
    slot: {
      agent,
      rank,
      left: R,
      right: R + LABEL_GAP + agent.nameWidth + COUNT_GAP + agent.countWidth,
      x: 0,
      y: 0,
      layer: 0,
      nbrs: [],
      parent: null,
    },
    mark: 0,
    depth: null,
    out: [],
    linked: false,
  }));
  const byName = new Map(vertices.map((vertex) => [vertex.agent.name, vertex]));

  const links: Link[] = [];
  for (const call of calls) {
    const from = byName.get(call.from);
    const to = byName.get(call.to);
    if (!from || !to || from === to) {
      continue;
    }
    const link: Link = {
      index: links.length,
      call,
      from,
      to,
      ret: false,
      twin: null,
      top: from,
      bottom: to,
      chain: [],
      angleTop: 0,
      angleBottom: 0,
      pts: [],
      len: [],
      line: "",
      band: "",
      head: "",
      spot: { x: 0, y: 0, width: 0 },
    };
    links.push(link);
    from.out.push(link);
    from.linked = true;
    to.linked = true;
  }

  // Agents without calls: a grid at the bottom, on its own panel.
  const loose = vertices
    .filter((vertex) => !vertex.linked)
    .map((vertex) => vertex.slot);
  let tray: AgentMapLayout["tray"] = null;
  for (let rowCount = 1; loose.length > 0 && !tray; rowCount++) {
    const columns = Math.ceil(loose.length / rowCount);
    const columnWidth = Array.from({ length: columns }, (_, column) =>
      Math.max(
        ...loose
          .filter((_, i) => i % columns === column)
          .map((slot) => slot.left + slot.right),
      ),
    );
    const sum = columnWidth.reduce((total, value) => total + value, 0);
    for (const gap of [32, 24, 16]) {
      const trayWidth = sum + gap * (columns - 1) + 2 * TRAY_PAD;
      if (trayWidth > W && !(columns === 1 && gap === 16)) {
        continue;
      }
      const trayHeight =
        rowCount * 2 * R + (rowCount - 1) * TRAY_ROW_GAP + 2 * TRAY_PAD;
      const placed = {
        x: Math.round((W - trayWidth) / 2),
        y: H - trayHeight,
        width: trayWidth,
        height: trayHeight,
      };
      loose.forEach((slot, i) => {
        const column = i % columns;
        slot.x =
          placed.x +
          TRAY_PAD +
          R +
          columnWidth
            .slice(0, column)
            .reduce((total, value) => total + value + gap, 0);
        slot.y =
          placed.y +
          TRAY_PAD +
          R +
          Math.floor(i / columns) * (2 * R + TRAY_ROW_GAP);
      });
      tray = placed;
      break;
    }
  }

  // Two-way pair: the lighter direction is the return edge.
  for (const link of links) {
    const twin = links.find(
      (other) => other.from === link.to && other.to === link.from,
    );
    if (twin) {
      link.twin = twin;
      link.ret =
        link.call.calls < twin.call.calls ||
        (link.call.calls === twin.call.calls && link.index > twin.index);
    }
  }
  // Any other loop: the edge that closes it is a return edge too.
  const visit = (vertex: Vertex) => {
    vertex.mark = 1;
    for (const link of vertex.out) {
      if (link.ret) {
        continue;
      }
      if (link.to.mark === 1) {
        link.ret = true;
      } else if (link.to.mark === 0) {
        visit(link.to);
      }
    }
    vertex.mark = 2;
  };
  for (const vertex of vertices) {
    if (vertex.mark === 0) {
      visit(vertex);
    }
  }
  for (const link of links) {
    link.top = link.ret ? link.to : link.from;
    link.bottom = link.ret ? link.from : link.to;
  }

  // Layer = longest path from the agents nobody calls.
  const depthOf = (vertex: Vertex): number => {
    if (vertex.depth === null) {
      vertex.depth = 0;
      vertex.depth =
        Math.max(
          -1,
          ...links
            .filter((link) => link.bottom === vertex)
            .map((link) => depthOf(link.top)),
        ) + 1;
    }
    return vertex.depth;
  };
  const rows: Slot[][] = [];
  const rowAt = (layer: number) => {
    while (rows.length <= layer) {
      rows.push([]);
    }
    return rows[layer];
  };
  for (const vertex of vertices) {
    if (!vertex.linked) {
      continue;
    }
    vertex.slot.layer = depthOf(vertex);
    rowAt(vertex.slot.layer).push(vertex.slot);
  }
  // An edge that skips a layer gets a lane in it, so it never runs through a node.
  for (const link of links) {
    const top = link.top.slot;
    const bottom = link.bottom.slot;
    link.chain = [top];
    for (let layer = top.layer + 1; layer < bottom.layer; layer++) {
      const lane: Slot = {
        agent: null,
        rank: Infinity,
        left: LANE,
        right: LANE,
        x: 0,
        y: 0,
        layer,
        nbrs: [],
        parent: null,
      };
      rowAt(layer).push(lane);
      link.chain.push(lane);
    }
    link.chain.push(bottom);
  }
  const steps: Step[][] = rows.slice(1).map(() => []);
  for (const link of links) {
    for (let i = 0; i + 1 < link.chain.length; i++) {
      const a = link.chain[i];
      const b = link.chain[i + 1];
      steps[a.layer].push({ a, b, link });
      a.nbrs.push(b);
      b.nbrs.push(a);
    }
  }
  const allSteps = steps.flat();

  // Order inside the layers: fewest crossings, then rows centred on one axis and short edges.
  let order = rows;
  if (rows.length > 0) {
    let best: { cost: number; rows: Slot[][] } | null = null;
    for (const candidate of rowOrders(rows, steps)) {
      pack(candidate);
      relax(candidate, -Infinity, Infinity, 16);
      const span = extent(candidate.flat());
      const offAxis = candidate.reduce((sum, row) => {
        const last = row[row.length - 1];
        return (
          sum +
          Math.abs(
            (row[0].x - row[0].left + last.x + last.right - span.lo - span.hi) /
              2,
          )
        );
      }, 0);
      const cost =
        allSteps.reduce((sum, step) => sum + Math.abs(step.a.x - step.b.x), 0) +
        2 * offAxis;
      if (!best || cost < best.cost - 0.5) {
        best = { cost, rows: candidate };
      }
    }
    if (best) {
      order = best.rows;
    }
    pack(order);
    relax(order, -Infinity, Infinity, 32);
  }
  const all = order.flat();

  // x: separate call graphs sit side by side with even gaps, the whole centred.
  if (all.length > 0) {
    for (const step of allSteps) {
      const a = rootOf(step.a);
      const b = rootOf(step.b);
      if (a !== b) {
        a.parent = b;
      }
    }
    const parts = [...new Set(all.map(rootOf))]
      .map((root) => all.filter((slot) => rootOf(slot) === root))
      .map((list) => ({
        list,
        ...extent(list),
        rank: Math.min(...list.map((slot) => slot.rank)),
      }))
      .sort((p, q) => p.lo - q.lo);
    const apart = parts.every(
      (part, i) => i === 0 || part.lo >= parts[i - 1].hi,
    );
    // Busiest call graph first.
    parts.sort((p, q) => p.rank - q.rank);
    const used = parts.reduce((sum, part) => sum + part.hi - part.lo, 0);
    if (
      parts.length > 1 &&
      apart &&
      used + NODE_GAP * (parts.length - 1) <= W
    ) {
      const gap = Math.max(
        NODE_GAP,
        Math.min(GROUP_GAP_MAX, (W - used) / (parts.length + 1)),
      );
      let x = (W - used - gap * (parts.length - 1)) / 2;
      for (const part of parts) {
        for (const slot of part.list) {
          slot.x += x - part.lo;
        }
        x += part.hi - part.lo + gap;
      }
    } else {
      const span = extent(all);
      for (const slot of all) {
        slot.x += (W - span.lo - span.hi) / 2;
      }
      if (span.hi - span.lo > W) {
        relax(order, 0, W, 32);
      }
    }
  }

  // y: layers share the height above the panel.
  const corner =
    order.length > 0 &&
    order[0].some((slot) => slot.x - slot.left - 8 < TOOLBAR.width - PAD);
  const top = corner ? TOOLBAR.height - PAD + 4 : 0;
  // The drawing grows past the box when layers and panel need more room; the view then scales it down.
  const layered =
    order.length > 0
      ? top + 2 * R + MIN_LAYER_GAP * (order.length - 1) + (tray ? TRAY_GAP : 0)
      : 0;
  const tall = Math.max(H, layered + (tray ? tray.height : 0));
  if (tray && tall > H) {
    tray.y += tall - H;
    for (const slot of loose) {
      slot.y += tall - H;
    }
  }
  const bottom = tray ? tray.y - TRAY_GAP : tall;
  const step =
    order.length > 1
      ? Math.min(MAX_LAYER_GAP, (bottom - top - 2 * R) / (order.length - 1))
      : 0;
  const firstY =
    top + R + (bottom - top - 2 * R - step * (order.length - 1)) / 2;
  order.forEach((row, i) => {
    for (const slot of row) {
      slot.x = Math.round(slot.x);
      slot.y = Math.round(firstY + i * step);
    }
  });
  // An edge that is a pixel or two off vertical becomes vertical.
  for (const slot of all) {
    const above = slot.nbrs.find(
      (other) => other.layer < slot.layer && Math.abs(other.x - slot.x) <= 2,
    );
    if (above) {
      slot.x = above.x;
    }
  }
  if (tray && all.length === 0) {
    const shift = Math.round((tall - tray.height) / 2) - tray.y;
    tray.y += shift;
    for (const slot of loose) {
      slot.y += shift;
    }
  }

  // Ports: edges fan out over the lower arc of the caller and the upper arc of the callee.
  // The fan leans towards where its edges go, so far targets get a softer bend.
  const fan = (list: Step[], end: "a" | "b", slot: Slot) => {
    const count = list.length;
    const gap = count < 2 ? 0 : Math.min(FAN_STEP, FAN_MAX / (count - 1));
    const room = Math.min(LEAN_MAX, FAN_MAX / 2 - (gap * (count - 1)) / 2);
    const mean =
      list.reduce((sum, item) => sum + item[end].x - slot.x, 0) /
      Math.max(count, 1);
    const lean = Math.max(
      -room,
      Math.min(
        room,
        (0.5 * Math.atan2(mean, Math.max(step, 1)) * 180) / Math.PI,
      ),
    );
    return list.map(
      (_, i) => ((lean + (i - (count - 1) / 2) * gap) * Math.PI) / 180,
    );
  };
  const byPort = (end: "a" | "b") => (p: Step, q: Step) =>
    p[end].x - q[end].x ||
    Number(q.link.ret) - Number(p.link.ret) ||
    p.link.index - q.link.index;
  for (const slot of all) {
    if (!slot.agent) {
      continue;
    }
    const down = allSteps.filter((item) => item.a === slot).sort(byPort("b"));
    fan(down, "b", slot).forEach((angle, i) => {
      down[i].link.angleTop = angle;
    });
    const up = allSteps.filter((item) => item.b === slot).sort(byPort("a"));
    fan(up, "a", slot).forEach((angle, i) => {
      up[i].link.angleBottom = angle;
    });
  }

  // Edge geometry: one smooth curve per edge, radial at both tiles.
  for (const link of links) {
    const a = link.chain[0];
    const b = link.chain[link.chain.length - 1];
    // Leaving a and arriving at b, both pointing down.
    const leave = { x: Math.sin(link.angleTop), y: Math.cos(link.angleTop) };
    const arrive = {
      x: -Math.sin(link.angleBottom),
      y: Math.cos(link.angleBottom),
    };
    // The line runs 1px into the arrowhead so no gap shows between them.
    const radiusA = rim(leave) + (link.ret ? TIP + HEAD - 1 : 0);
    const radiusB = rim(arrive) + (link.ret ? 0 : TIP + HEAD - 1);
    const start = { x: a.x + leave.x * radiusA, y: a.y + leave.y * radiusA };
    const end = { x: b.x - arrive.x * radiusB, y: b.y - arrive.y * radiusB };
    const knots = [
      { p: start, t: leave },
      ...link.chain
        .slice(1, -1)
        .map((lane) => ({ p: { x: lane.x, y: lane.y }, t: { x: 0, y: 1 } })),
      { p: end, t: arrive },
    ];
    const bow = link.ret && link.twin && knots.length === 2 ? -BOW : 0;
    const curves: Point[][] = [];
    for (let i = 0; i + 1 < knots.length; i++) {
      const from = knots[i];
      const to = knots[i + 1];
      const half = (to.p.y - from.p.y) / 2;
      curves.push([
        from.p,
        {
          x: from.p.x + (from.t.x / from.t.y) * half + bow,
          y: from.p.y + half,
        },
        { x: to.p.x - (to.t.x / to.t.y) * half + bow, y: to.p.y - half },
        to.p,
      ]);
    }
    const body = curves
      .map(
        (curve) => "C" + pt(curve[1]) + " " + pt(curve[2]) + " " + pt(curve[3]),
      )
      .join("");
    link.line = "M" + pt(start) + body;
    link.band = "M" + pt(a) + "L" + pt(start) + body + "L" + pt(b);
    // Arrowhead: tip just outside the tile of the callee, pointing at its centre.
    const target = link.ret ? a : b;
    const direction = link.ret ? { x: -leave.x, y: -leave.y } : arrive;
    const tip = {
      x: target.x - direction.x * (rim(direction) + TIP),
      y: target.y - direction.y * (rim(direction) + TIP),
    };
    const base = {
      x: tip.x - direction.x * HEAD,
      y: tip.y - direction.y * HEAD,
    };
    const side = {
      x: (-direction.y * HEAD_W) / 2,
      y: (direction.x * HEAD_W) / 2,
    };
    link.head =
      "M" +
      pt(tip) +
      "L" +
      pt({ x: base.x + side.x, y: base.y + side.y }) +
      "L" +
      pt({ x: base.x - side.x, y: base.y - side.y }) +
      "Z";
    // Points along the line, for placing the call count.
    for (const curve of curves) {
      for (let s = 0; s <= 48; s++) {
        const t = s / 48;
        const m = 1 - t;
        link.pts.push({
          x:
            m * m * m * curve[0].x +
            3 * m * m * t * curve[1].x +
            3 * m * t * t * curve[2].x +
            t * t * t * curve[3].x,
          y:
            m * m * m * curve[0].y +
            3 * m * m * t * curve[1].y +
            3 * m * t * t * curve[2].y +
            t * t * t * curve[3].y,
        });
      }
    }
    link.len = [0];
    for (let i = 1; i < link.pts.length; i++) {
      link.len.push(
        link.len[i - 1] +
          Math.hypot(
            link.pts[i].x - link.pts[i - 1].x,
            link.pts[i].y - link.pts[i - 1].y,
          ),
      );
    }
  }
  const along = (link: Link, fraction: number): Point => {
    const target = fraction * link.len[link.len.length - 1];
    let i = 1;
    while (i < link.len.length - 1 && link.len[i] < target) {
      i++;
    }
    const t =
      (target - link.len[i - 1]) /
      Math.max(link.len[i] - link.len[i - 1], 0.001);
    return {
      x: link.pts[i - 1].x + (link.pts[i].x - link.pts[i - 1].x) * t,
      y: link.pts[i - 1].y + (link.pts[i].y - link.pts[i - 1].y) * t,
    };
  };

  // Band width is in proportion to calls: half the calls, half the width.
  const most = Math.max(...links.map((link) => link.call.calls));
  const bandOf = (count: number) =>
    Math.max(BAND_MIN, (BAND_MAX * count) / most);

  // Call counts: each on its own line, clear of nodes, other counts and other lines.
  const placed = [...all.filter((slot) => slot.agent), ...loose];
  const taken: Box[] = placed.map((slot) => ({
    x0: slot.x - slot.left - 4,
    x1: slot.x + slot.right + 4,
    y0: slot.y - R - 4,
    y1: slot.y + R + 4,
  }));
  const overlaps = (p: Box, q: Box) =>
    p.x0 < q.x1 && q.x0 < p.x1 && p.y0 < q.y1 && q.y0 < p.y1;
  const byWeight = [...links].sort(
    (p, q) => q.call.calls - p.call.calls || p.index - q.index,
  );
  for (const link of byWeight) {
    const labelWidth = link.call.labelWidth + 8;
    // A two-way pair keeps its counts apart: each sits nearer its caller.
    const nearCaller = link.ret ? 0.66 : 0.34;
    const centre = link.twin ? nearCaller : 0.5;
    let best: { cost: number; point: Point; box: Box } | null = null;
    for (const fraction of LABEL_SPOTS) {
      const point = along(link, fraction);
      const box = {
        x0: point.x - labelWidth / 2 - 2,
        x1: point.x + labelWidth / 2 + 2,
        y0: point.y - PATCH_H / 2 - 2,
        y1: point.y + PATCH_H / 2 + 2,
      };
      let cost = Math.abs(fraction - centre) * 10;
      for (const other of taken) {
        if (overlaps(box, other)) {
          cost += 1000;
        }
      }
      for (const other of links) {
        if (other === link) {
          continue;
        }
        const margin = 2 + bandOf(other.call.calls) / 2;
        const crossed = other.pts.some(
          (q) =>
            q.x > box.x0 - margin &&
            q.x < box.x1 + margin &&
            q.y > box.y0 - margin &&
            q.y < box.y1 + margin,
        );
        if (crossed) {
          cost += 100;
        }
      }
      if (!best || cost < best.cost) {
        best = { cost, point, box };
      }
    }
    if (best) {
      taken.push(best.box);
      link.spot = {
        x: Math.round(best.point.x),
        y: Math.round(best.point.y),
        width: labelWidth,
      };
    }
  }

  const span = all.length > 0 ? extent(all) : { lo: 0, hi: W };
  return {
    width: Math.max(W, span.hi, tray ? tray.x + tray.width : 0),
    height: tall,
    tray,
    nodes: placed.map((slot) => ({
      name: slot.agent?.name ?? "",
      x: slot.x,
      y: slot.y,
      width: R + slot.right + 8,
      countX: slot.x + R + LABEL_GAP + (slot.agent?.nameWidth ?? 0) + COUNT_GAP,
    })),
    edges: byWeight.map((link) => ({
      from: link.call.from,
      to: link.call.to,
      calls: link.call.calls,
      band: link.band,
      bandWidth: round2(bandOf(link.call.calls)),
      line: link.line,
      head: link.head,
      label: link.spot,
    })),
  };
}
