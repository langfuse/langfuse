/** Islands layout: agents joined by calls share one landmass, the rest are islets in a grid. */
import { type VizCall, groupByCalls } from "./agentViz";

export type IslandsAgent = {
  name: string;
  traces: number | null;
  /** Widths of the name and the trace count as drawn. */
  nameWidth: number;
  countWidth: number;
};
export type IslandsLayout = {
  width: number;
  height: number;
  nodes: Array<{
    name: string;
    /** Centre of the tile and of the land under it. */
    x: number;
    y: number;
    /** Radius of the land, by trace count. */
    r: number;
    labelX: number;
    countX: number;
    /** Right end of the label. */
    right: number;
  }>;
  /** Land between two agents that call each other, in either direction. */
  bridges: Array<{ from: string; to: string; d: string; width: number }>;
};

/** Space kept free along the frame. */
const PAD = 24;
/** Land radius of an agent without traces: the tile plus a rim. */
const R_MIN = 20;
const BRIDGE_MIN = 14;
const BRIDGE_MAX = 28;
/** Width of the bay between the trunk and a branch, and of its mouth. */
const BAY = 26;
const MOUTH = 22;
const LABEL_GAP = 8;
const COUNT_GAP = 8;
/** Half the height of a label line, and the room kept around a label. */
const LABEL_HALF = 10;
const LABEL_CLEAR = 5;
const MIN_PITCH = 28;
/** Sideways step from one agent to the next down a chain. */
const ZIG = 14;
/** How far before a branch its bridge leaves the trunk. */
const KNEE = 26;
/** Sea between the labels of one range and the land of the next. */
const RANGE_GAP = 44;
/** Corner radius where the land turns into the next range. */
const TURN = 30;
const MAX_RANGES = 6;
/** How much shorter an island must get before an agent is parted from its branches. */
const PARTED_COST = 1.15;
const BLOCK_GAP = 56;
const SHELF_GAP = 40;
const ISLET_COLUMN_GAP = 36;
const ISLET_ROW_GAP = 16;
/** Largest land radius and the neck between joined agents, roomiest first. */
const FITS = [
  { rMax: 34, neck: 10 },
  { rMax: 33, neck: 9 },
  { rMax: 32, neck: 8 },
  { rMax: 31, neck: 7 },
  { rMax: 30, neck: 6 },
  { rMax: 29, neck: 5 },
  { rMax: 28, neck: 4 },
  { rMax: 27, neck: 3 },
  { rMax: 26, neck: 2 },
];

type Point = { x: number; y: number };
type Spot = {
  name: string;
  r: number;
  nameWidth: number;
  labelWidth: number;
  x: number;
  y: number;
  labelX: number;
};
type Span = {
  from: string;
  to: string;
  width: number;
  points: Point[];
  /** Corner radius at the inner points. */
  round: number;
};
type Block = { width: number; height: number; spots: Spot[]; spans: Span[] };
type Row = Spot & {
  indent: number;
  parent: Row | null;
  /** The last agent under its caller: the land carries straight on to it. */
  last: boolean;
  row: number;
  /** Steps down a chain since it left its trunk or started a range. */
  chain: number;
  range: number;
};

const EMPTY: Block = { width: 0, height: 0, spots: [], spans: [] };

const pairKey = (a: string, b: string) => (a < b ? a + "\n" + b : b + "\n" + a);

/** A line through `points`, its inner corners rounded. */
function trace(points: Point[], round: number): string {
  return points
    .map((point, index) => {
      const before = points[index - 1];
      const after = points[index + 1];
      const at = point.x + " " + point.y;
      if (!before) {
        return "M" + at;
      }
      const inLength = Math.hypot(point.x - before.x, point.y - before.y);
      const outLength = after
        ? Math.hypot(after.x - point.x, after.y - point.y)
        : 0;
      const cut = Math.min(round, inLength / 2, outLength / 2);
      if (!after || cut <= 0) {
        return "L" + at;
      }
      const enter = {
        x: point.x - ((point.x - before.x) / inLength) * cut,
        y: point.y - ((point.y - before.y) / inLength) * cut,
      };
      const leave = {
        x: point.x + ((after.x - point.x) / outLength) * cut,
        y: point.y + ((after.y - point.y) / outLength) * cut,
      };
      return (
        "L" +
        Math.round(enter.x) +
        " " +
        Math.round(enter.y) +
        "Q" +
        at +
        " " +
        Math.round(leave.x) +
        " " +
        Math.round(leave.y)
      );
    })
    .join("");
}

/** Height `other` must keep from `owner` so its land stays clear of the owner's label. */
function underLabel(owner: Spot, other: Spot): number {
  const from = owner.x + owner.r + LABEL_GAP - LABEL_CLEAR;
  const to = owner.x + owner.r + LABEL_GAP + owner.labelWidth + LABEL_CLEAR;
  const aside = Math.max(0, from - other.x, other.x - to);
  if (aside >= other.r) {
    return 0;
  }
  return (
    Math.sqrt(other.r * other.r - aside * aside) + LABEL_HALF + LABEL_CLEAR
  );
}

/** Where each of `parts` runs starts, the longest run as short as possible. */
function splitRuns(sizes: number[], parts: number): number[] {
  const total = sizes.reduce((sum, size) => sum + size, 0);
  const startsFor = (cap: number) => {
    const starts = [0];
    let run = 0;
    sizes.forEach((size, index) => {
      if (run > 0 && run + size > cap) {
        starts.push(index);
        run = 0;
      }
      run += size;
    });
    return starts;
  };
  for (let cap = Math.max(1, ...sizes); cap < total; cap++) {
    const starts = startsFor(cap);
    if (starts.length <= parts) {
      return starts;
    }
  }
  return [0];
}

/**
 * One landmass: every agent on its own line, its label on the sea to the east. Each agent hangs
 * under the agent it shares the most calls with; the largest branch runs straight on, smaller
 * ones step east. An island too tall for the box folds into ranges that run down, up, down; with
 * `parted`, a range may also start between the branches of one agent.
 * Calls between agents that already share the land add no bridge.
 */
function layoutIsland(
  members: Spot[],
  widths: Map<string, number>,
  called: Set<string>,
  neck: number,
  maxRanges: number,
  parted: boolean,
  availWidth: number,
  availHeight: number,
): Block {
  const order = new Map(members.map((member, index) => [member.name, index]));
  const rank = (name: string) => order.get(name) ?? 0;
  const neighbours = new Map<string, string[]>(
    members.map((member) => [member.name, []]),
  );
  for (const key of widths.keys()) {
    const [a, b] = key.split("\n");
    if (a !== undefined && b !== undefined && order.has(a) && order.has(b)) {
      neighbours.get(a)?.push(b);
      neighbours.get(b)?.push(a);
    }
  }
  const widthOf = (a: string, b: string) =>
    widths.get(pairKey(a, b)) ?? BRIDGE_MIN;

  const root = members.find((member) => !called.has(member.name)) ?? members[0];
  if (!root) {
    return EMPTY;
  }
  const reached = new Set([root.name]);
  const children = new Map<string, string[]>();
  while (reached.size < members.length) {
    let best: { from: string; to: string; width: number } | null = null;
    for (const member of members) {
      if (!reached.has(member.name)) {
        continue;
      }
      const next = [...(neighbours.get(member.name) ?? [])].sort(
        (a, b) => rank(a) - rank(b),
      );
      for (const other of next) {
        const width = widthOf(member.name, other);
        if (!reached.has(other) && (best === null || width > best.width)) {
          best = { from: member.name, to: other, width };
        }
      }
    }
    if (best === null) {
      break;
    }
    reached.add(best.to);
    children.set(best.from, [...(children.get(best.from) ?? []), best.to]);
  }
  const weight = new Map<string, number>();
  const weigh = (name: string): number => {
    const total = (children.get(name) ?? []).reduce(
      (sum, child) => sum + weigh(child),
      1,
    );
    weight.set(name, total);
    return total;
  };
  weigh(root.name);

  const spotOf = new Map(members.map((member) => [member.name, member]));
  const rows: Row[] = [];
  const place = (
    name: string,
    indent: number,
    parent: Row | null,
    last: boolean,
  ) => {
    const spot = spotOf.get(name);
    if (!spot) {
      return;
    }
    const row: Row = {
      ...spot,
      indent,
      parent,
      last,
      row: rows.length,
      chain: 0,
      range: 0,
    };
    rows.push(row);
    const below = [...(children.get(name) ?? [])].sort(
      (a, b) =>
        (weight.get(a) ?? 0) - (weight.get(b) ?? 0) || rank(a) - rank(b),
    );
    below.forEach((child, index) => {
      const isLast = index === below.length - 1;
      place(child, isLast ? indent : indent + 1, row, isLast);
    });
  };
  place(root.name, 0, null, true);

  const trunk: Row[] = [];
  let onTrunk: Row | undefined = rows[0];
  while (onTrunk) {
    const current: Row = onTrunk;
    trunk.push(current);
    onTrunk = rows.find((row) => row.parent === current && row.last);
  }
  const trunkSet = new Set(trunk);
  /** The trunk agent the land runs on to from `row`: itself, or the one after its caller. */
  const onward = (row: Row | undefined) =>
    row === undefined || trunkSet.has(row)
      ? row
      : rows.find((other) => other.parent === row.parent && other.last);
  // What a range can start with: a trunk agent, or a branch of one with all under it.
  const units = rows.filter(
    (row) => row.parent === null || trunkSet.has(row.parent),
  );
  const sizesOf = (starts: Row[]) =>
    starts.map(
      (start, index) => (starts[index + 1]?.row ?? rows.length) - start.row,
    );
  const maxR = Math.max(...rows.map((row) => row.r));
  const maxWidth = Math.max(
    BRIDGE_MIN,
    ...rows.map((row) => (row.parent ? widthOf(row.parent.name, row.name) : 0)),
  );
  // A branch stands far enough east that the trunk passes it with a bay between.
  const step = Math.ceil(ZIG + maxR + maxWidth / 2 + BAY);

  const pitch = (above: Row, below: Row) => {
    const joined = below.parent === above;
    const link = widthOf(above.name, below.name);
    const dx = below.x - above.x;
    const reach = above.r + below.r + (joined ? neck : MOUTH);
    let gap = Math.max(
      MIN_PITCH,
      Math.sqrt(Math.max(0, reach * reach - dx * dx)),
      underLabel(above, below),
      underLabel(below, above),
    );
    if (joined) {
      // The bridge passes the western agent's label with room to spare.
      const west = dx >= 0 ? above : below;
      const run = Math.abs(dx);
      if (run > west.r + LABEL_GAP - link / 2) {
        gap = Math.max(
          gap,
          (run * (LABEL_HALF + LABEL_CLEAR + link / 2)) / (west.r + LABEL_GAP),
        );
      }
    }
    const caller = below.parent;
    if (caller && !joined && !below.last) {
      // The bridge that turns in from the trunk keeps clear of the agent before it.
      const run = below.x - (step * caller.indent + ZIG);
      const width = widthOf(caller.name, below.name);
      gap = Math.max(
        gap,
        ((above.r + width / 2 + MOUTH) * Math.hypot(run, KNEE) -
          KNEE * (above.x - below.x)) /
          run,
      );
    }
    return Math.ceil(gap);
  };

  const fold = (firstRows: number[]): Block => {
    for (const row of rows) {
      row.range = firstRows.filter((first) => first <= row.row).length - 1;
      const opens = firstRows.includes(row.row);
      row.chain = opens || !row.last || !row.parent ? 0 : row.parent.chain + 1;
      row.x = step * row.indent + (row.chain % 2 === 1 ? ZIG : 0);
      row.labelX = row.x + row.r + LABEL_GAP;
    }
    // Where the land turns out of each range, and where the trunk runs into each range.
    const turns: number[] = [];
    const spines: number[] = [];
    const edges: number[] = [];
    let cursor = 0;
    let anchor = 0;
    let heading = 1;
    firstRows.forEach((_, range) => {
      const own = rows.filter((row) => row.range === range);
      const opener = own[0];
      const entering = range > 0 ? onward(opener) : undefined;
      const inWidth = entering?.parent
        ? widthOf(entering.parent.name, entering.name)
        : 0;
      // The trunk comes in ahead of the first agent, which is a branch of an earlier one.
      const led = entering !== undefined && entering !== opener;
      let along = 0;
      own.forEach((below, index) => {
        const above = own[index - 1];
        if (above) {
          along += pitch(above, below);
        } else if (led) {
          along = Math.ceil(
            Math.max(KNEE + TURN, below.r + inWidth / 2 + MOUTH),
          );
        }
        below.y = along;
      });
      const spine = entering?.range === range ? entering.x : 0;
      const left = Math.min(
        ...own.map((row) => row.x - row.r),
        led ? spine - inWidth / 2 : Infinity,
      );
      const right = Math.max(...own.map((row) => row.labelX + row.labelWidth));
      const reach = Math.max(...own.map((row) => row.y + row.r));
      const shift = cursor - left;
      for (const row of own) {
        row.x += shift;
        row.labelX += shift;
        row.y = anchor + heading * row.y;
      }
      spines.push(shift + spine);
      edges.push(
        anchor - heading * (led ? inWidth / 2 : (opener?.r ?? 0)),
        anchor + heading * reach,
      );
      const leaving = onward(rows[firstRows[range + 1] ?? -1]);
      if (leaving?.parent) {
        // The land runs on past the last line, turns east and takes the next range the other way.
        const width = widthOf(leaving.parent.name, leaving.name);
        anchor += heading * (reach + MOUTH + width / 2);
        edges.push(anchor + (heading * width) / 2);
        heading = -heading;
      }
      turns.push(anchor);
      cursor += right - left + RANGE_GAP;
    });

    const spans: Span[] = [];
    for (const lower of rows) {
      const upper = lower.parent;
      if (!upper) {
        continue;
      }
      const width = widthOf(upper.name, lower.name);
      const ends = { from: upper.name, to: lower.name, width };
      const start = { x: upper.x, y: upper.y };
      const end = { x: lower.x, y: lower.y };
      if (lower.range !== upper.range && lower.last) {
        const points = [start];
        let at = start;
        for (let range = upper.range; range < lower.range; range++) {
          const turn = turns[range] ?? at.y;
          at = { x: spines[range + 1] ?? at.x, y: turn };
          points.push({ x: points[points.length - 1]?.x ?? at.x, y: turn }, at);
        }
        if (at.x !== end.x || at.y !== end.y) {
          points.push(end);
        }
        spans.push({ ...ends, points, round: TURN });
      } else if (lower.range !== upper.range) {
        // From the trunk where it runs through this range, past its turn.
        const x = spines[lower.range] ?? lower.x;
        const turn = turns[lower.range - 1] ?? lower.y;
        const toward = lower.y > turn ? 1 : -1;
        spans.push({
          ...ends,
          points: [
            { x, y: turn + toward * TURN },
            { x, y: lower.y - toward * KNEE },
            end,
          ],
          round: 0,
        });
      } else if (lower.row === upper.row + 1 || lower.last) {
        spans.push({ ...ends, points: [start, end], round: 0 });
      } else {
        // Along the trunk, then east into the branch.
        const trunkEnd = rows.find(
          (row) =>
            row.parent === upper && row.last && row.range === upper.range,
        );
        const toward = lower.y > upper.y ? 1 : -1;
        const kneeY = lower.y - toward * KNEE;
        const share = trunkEnd ? (kneeY - upper.y) / (trunkEnd.y - upper.y) : 0;
        const kneeX = upper.x + ((trunkEnd?.x ?? upper.x) - upper.x) * share;
        spans.push({
          ...ends,
          points: [start, { x: kneeX, y: kneeY }, end],
          round: 0,
        });
      }
    }

    const top = Math.min(...edges, ...rows.map((row) => row.y - row.r));
    const bottom = Math.max(...edges, ...rows.map((row) => row.y + row.r));
    const settle = (point: Point) => ({
      x: Math.round(point.x),
      y: Math.round(point.y - top),
    });
    return {
      width: Math.ceil(cursor - RANGE_GAP),
      height: Math.ceil(bottom - top),
      spots: rows.map((row) => ({
        name: row.name,
        r: row.r,
        nameWidth: row.nameWidth,
        labelWidth: row.labelWidth,
        ...settle(row),
        labelX: Math.round(row.labelX),
      })),
      spans: spans.map((span) => ({
        ...span,
        points: span.points.map(settle),
      })),
    };
  };

  // The fewest ranges that fit; an agent keeps its branches beside it when that fits too.
  const tried = new Set<string>();
  let pick: { block: Block; cost: number } | null = null;
  for (let ranges = 1; ranges <= Math.min(maxRanges, units.length); ranges++) {
    for (const starts of parted ? [trunk, units] : [trunk]) {
      const firstRows = splitRuns(sizesOf(starts), ranges).map(
        (index) => starts[index]?.row ?? 0,
      );
      const key = firstRows.join(" ");
      if (tried.has(key)) {
        continue;
      }
      tried.add(key);
      const block = fold(firstRows);
      if (pick !== null && block.width > availWidth) {
        continue;
      }
      if (block.height <= availHeight) {
        return block;
      }
      const cost = block.height * (starts === units ? PARTED_COST : 1);
      if (pick === null || cost < pick.cost) {
        pick = { block, cost };
      }
    }
  }
  return pick?.block ?? EMPTY;
}

/** Islets in rows, busiest first; tiles and labels line up down each column. */
function layoutIslets(items: Spot[], columns: number): Block {
  const rowCount = Math.ceil(items.length / columns);
  const columnR = Array.from({ length: columns }, (_, column) =>
    Math.max(
      0,
      ...items.filter((_, i) => i % columns === column).map((item) => item.r),
    ),
  );
  const columnLabel = Array.from({ length: columns }, (_, column) =>
    Math.max(
      0,
      ...items
        .filter((_, i) => i % columns === column)
        .map((item) => item.labelWidth),
    ),
  );
  const rowR = Array.from({ length: rowCount }, (_, row) =>
    Math.max(
      0,
      ...items
        .filter((_, i) => Math.floor(i / columns) === row)
        .map((item) => item.r),
    ),
  );
  const columnX: number[] = [];
  let x = 0;
  columnR.forEach((r, column) => {
    columnX.push(x);
    x +=
      2 * Math.ceil(r) +
      LABEL_GAP +
      (columnLabel[column] ?? 0) +
      ISLET_COLUMN_GAP;
  });
  const rowY: number[] = [];
  let y = 0;
  rowR.forEach((r) => {
    rowY.push(y);
    y += 2 * Math.ceil(r) + ISLET_ROW_GAP;
  });
  return {
    width: Math.max(0, x - ISLET_COLUMN_GAP),
    height: Math.max(0, y - ISLET_ROW_GAP),
    spots: items.map((item, index) => {
      const column = index % columns;
      const row = Math.floor(index / columns);
      const r = Math.ceil(columnR[column] ?? item.r);
      const cx = (columnX[column] ?? 0) + r;
      return {
        ...item,
        x: cx,
        y: (rowY[row] ?? 0) + Math.ceil(rowR[row] ?? item.r),
        labelX: cx + r + LABEL_GAP,
      };
    }),
    spans: [],
  };
}

/** The widest grid of islets that fits `width`; one column when nothing fits. */
function fitIslets(items: Spot[], width: number): Block {
  for (let columns = Math.min(items.length, 8); columns > 1; columns--) {
    const block = layoutIslets(items, columns);
    if (block.width <= width) {
      return block;
    }
  }
  return layoutIslets(items, 1);
}

export function layoutIslands({
  agents,
  calls,
  width,
  height,
}: {
  agents: IslandsAgent[];
  calls: VizCall[];
  /** Inner size of the box. */
  width: number;
  height: number;
}): IslandsLayout {
  const availWidth = Math.max(0, width - 2 * PAD);
  const availHeight = Math.max(0, height - 2 * PAD);
  const known = new Set(agents.map((agent) => agent.name));
  const counts = new Map<string, number>();
  const called = new Set<string>();
  for (const call of calls) {
    if (call.from !== call.to && known.has(call.from) && known.has(call.to)) {
      const key = pairKey(call.from, call.to);
      counts.set(key, (counts.get(key) ?? 0) + call.count);
      called.add(call.to);
    }
  }
  const maxCount = Math.max(1, ...counts.values());
  const widths = new Map(
    [...counts].map(([key, count]) => [
      key,
      BRIDGE_MIN + ((BRIDGE_MAX - BRIDGE_MIN) * count) / maxCount,
    ]),
  );
  const maxTraces = Math.max(0, ...agents.map((agent) => agent.traces ?? 0));
  const groups = groupByCalls(
    agents.map((agent) => ({
      name: agent.name,
      count: "",
      traces: agent.traces,
    })),
    calls,
  );
  const byName = new Map(agents.map((agent) => [agent.name, agent]));

  // The fewest ranges first, agents beside their branches first, then the roomiest land.
  const attempts = Array.from({ length: MAX_RANGES }, (_, index) => index + 1)
    .flatMap((ranges) =>
      (ranges === 1 ? [false] : [false, true]).map((parted) => ({
        ranges,
        parted,
      })),
    )
    .flatMap((attempt) => FITS.map((fit) => ({ ...attempt, fit })));
  let islands: Block[] = [];
  let islets: Spot[] = [];
  for (const { ranges, parted, fit } of attempts) {
    const spotOf = (name: string): Spot[] => {
      const agent = byName.get(name);
      if (!agent) {
        return [];
      }
      const share =
        maxTraces > 0 ? Math.sqrt((agent.traces ?? 0) / maxTraces) : 0;
      return [
        {
          name,
          r: R_MIN + (fit.rMax - R_MIN) * share,
          nameWidth: agent.nameWidth,
          labelWidth:
            agent.nameWidth +
            (agent.countWidth > 0 ? COUNT_GAP + agent.countWidth : 0),
          x: 0,
          y: 0,
          labelX: 0,
        },
      ];
    };
    const spots = groups.map((group) =>
      group.flatMap((agent) => spotOf(agent.name)),
    );
    islands = spots
      .filter((group) => group.length > 1)
      .map((group) =>
        layoutIsland(
          group,
          widths,
          called,
          fit.neck,
          ranges,
          parted,
          availWidth,
          availHeight,
        ),
      );
    islets = spots.filter((group) => group.length === 1).flat();
    if (islands.every((island) => island.height <= availHeight)) {
      break;
    }
  }

  // Islands side by side, wrapping when the box is too narrow.
  const shelves: Block[][] = [[]];
  let used = 0;
  for (const island of islands) {
    const shelf = shelves[shelves.length - 1] ?? [];
    if (shelf.length > 0 && used + BLOCK_GAP + island.width > availWidth) {
      shelves.push([island]);
      used = island.width;
    } else {
      used += (shelf.length > 0 ? BLOCK_GAP : 0) + island.width;
      shelf.push(island);
    }
  }
  // Islets fill the room beside the last island, the rest goes below.
  let rest = islets;
  const lastShelf = shelves[shelves.length - 1] ?? [];
  if (lastShelf.length > 0 && rest.length > 0) {
    const room = availWidth - used - BLOCK_GAP;
    const tall = Math.max(
      shelves.length === 1 ? availHeight : 0,
      ...lastShelf.map((block) => block.height),
    );
    for (let columns = Math.min(rest.length, 8); columns >= 1; columns--) {
      if (layoutIslets(rest, columns).width > room) {
        continue;
      }
      let taken = Math.ceil(rest.length / columns) * columns;
      while (
        taken > 0 &&
        layoutIslets(rest.slice(0, taken), columns).height > tall
      ) {
        taken -= columns;
      }
      if (taken > 0) {
        lastShelf.push(layoutIslets(rest.slice(0, taken), columns));
        rest = rest.slice(taken);
      }
      break;
    }
  }
  if (rest.length > 0) {
    shelves.push([fitIslets(rest, availWidth)]);
  }

  const filled = shelves.filter((shelf) => shelf.length > 0);
  const shelfWidth = (shelf: Block[]) =>
    shelf.reduce((sum, block) => sum + block.width, 0) +
    BLOCK_GAP * (shelf.length - 1);
  const shelfHeight = (shelf: Block[]) =>
    Math.max(0, ...shelf.map((block) => block.height));
  const contentWidth = Math.max(0, ...filled.map(shelfWidth));
  const contentHeight =
    filled.reduce((sum, shelf) => sum + shelfHeight(shelf), 0) +
    SHELF_GAP * Math.max(0, filled.length - 1);
  const total = {
    width: Math.max(width, contentWidth + 2 * PAD),
    height: Math.max(height, contentHeight + 2 * PAD),
  };

  const layout: IslandsLayout = { ...total, nodes: [], bridges: [] };
  let top = Math.round((total.height - contentHeight) / 2);
  for (const shelf of filled) {
    let left = Math.round((total.width - shelfWidth(shelf)) / 2);
    for (const block of shelf) {
      const dx = left;
      const dy = top + Math.round((shelfHeight(shelf) - block.height) / 2);
      for (const spot of block.spots) {
        layout.nodes.push({
          name: spot.name,
          x: spot.x + dx,
          y: spot.y + dy,
          r: spot.r,
          labelX: spot.labelX + dx,
          countX: spot.labelX + dx + spot.nameWidth + COUNT_GAP,
          right: spot.labelX + dx + spot.labelWidth,
        });
      }
      for (const span of block.spans) {
        layout.bridges.push({
          from: span.from,
          to: span.to,
          width: span.width,
          d: trace(
            span.points.map((point) => ({
              x: point.x + dx,
              y: point.y + dy,
            })),
            span.round,
          ),
        });
      }
      left += block.width + BLOCK_GAP;
    }
    top += shelfHeight(shelf) + SHELF_GAP;
  }
  return layout;
}
