/**
 * Islands layout, second take. Every agent is a round piece of land sized by its count, every
 * call a land bridge with its count and an arrowhead on it. Labels sit on the sea beside, above
 * or below their land, always on a row. A first picture comes from the calls alone; a seeded
 * search then moves agents and labels until nothing overlaps and few bridges cross.
 */

export type Islands2Agent = {
  name: string;
  traces: number | null;
  /** Widths of the name and the count as drawn. */
  nameWidth: number;
  countWidth: number;
};
export type Islands2Call = {
  from: string;
  to: string;
  count: number;
  /** Width of the call count as drawn. */
  labelWidth: number;
};
export type Islands2Layout = {
  width: number;
  height: number;
  nodes: Array<{
    name: string;
    /** Centre of the tile and of the land under it. */
    x: number;
    y: number;
    /** Radius of the land; its area follows the agent's count. */
    r: number;
    /** Left end of the name and of the count, and the middle of their line. */
    nameX: number;
    countX: number;
    labelY: number;
    /** Ends of the label. */
    left: number;
    right: number;
  }>;
  bridges: Array<{
    from: string;
    to: string;
    /** Centre line of the land between caller and callee, and its width. */
    d: string;
    width: number;
    /** The land swells under the call count. */
    swell: { x: number; y: number; width: number; height: number };
    /** Centre of the call count. */
    number: { x: number; y: number };
    /** Arrowhead on the bridge, pointing at the callee. */
    head: string;
  }>;
};

/** Space kept free along the frame. */
const PAD = 16;
/** Labels sit on rows this far apart; call counts on rows or halfway between. */
const ROW = 26;
const HALF_ROW = ROW / 2;
const STEP = 4;
const R_MIN = 14;
const R_MAX = 36;
const BRIDGE_MIN = 11;
const BRIDGE_MAX = 24;
const LABEL_GAP = 8;
const COUNT_GAP = 8;
/** Half the height of a label line, and the sea between land and a label above or below it. */
const LABEL_HALF = 10;
const LABEL_RISE = 3;
/** Sea between two pieces of land without a bridge: in one group, and in different groups. */
const SEA = 18;
const GROUP_SEA = 30;
/** Sea between a bridge and land it does not join, and between two bridges. */
const CHANNEL = 12;
/** Room around a label. */
const LABEL_CLEAR = 5;
const LABEL_ROOM = 12;
/** The swell under a call count: half its height, and the room beside the digits. */
const PILL_HALF = 8;
const PILL_PAD = 4;
const HEAD = 7;
const HEAD_HALF = 3;
const HEAD_GAP = 2;
/** Bridge left free between the land and the call count. */
const END = 5;
/** How far the two bridges of a pair that calls both ways bow apart, and the least sea they span. */
const BOW = 2 * ROW;
const TWO_WAY_SPAN = 84;
/** Groups and lone agents keep this much sea around them when there is room. */
const SPREAD = 72;
/** Sea a bridge takes along its length, and how much more ground a picture needs than its parts. */
const BRIDGE_ROOM = 70;
const CROWDING = 1.5;
/** Nothing in the cost reaches further than this. */
const FAR = 90;

/** A segment this far into a rectangle counts in full, further in only in part. */
const DEEP = 12;
const DEEPER = 0.2;

/** Text on text counts this much more than text on land. */
const GLYPHS = 3;

const CROSSING = 400;
const SNAP = 2;
const SPREAD_WEIGHT = 0.6;
const OVER = 8;
/** In a box the picture should fit, a row too many counts like this share of an overlap as deep. */
const FIT = 0.1;
const TALL = 0.3;
const LEAN = 0.4;
const FLAT = 0.5;

/** Hops kept between agents no chain of calls joins, in the first picture. */
const LOOSE_HOPS = 2.6;
/** How much taller than the height to aim for the first picture is. */
const START_ROOM = 1.3;
const STEPS_EACH = 2200;
const STEPS_MOST = 45000;
const MEND_PASSES = 4;
/** Overlap, summed over the picture, that still leaves every gap open. */
const CLEAN = 4;
const ROUNDS = 2;
/** A picture that did not come out clean is tried again, when it is small enough to be quick. */
const TRIES = 3;
const TRIES_UP_TO = 20;

const EAST = 0;
const WEST = 1;
const NORTH = 2;
const SOUTH = 3;
const PLACES = [EAST, WEST, NORTH, SOUTH];

type Body = {
  name: string;
  r: number;
  nameWidth: number;
  labelWidth: number;
  group: number;
  spans: Span[];
  x: number;
  y: number;
  /** Where the label sits, and the row it is on. */
  place: number;
  row: number;
  labelY: number;
  left: number;
  right: number;
  /** Box around land and label. */
  x0: number;
  x1: number;
  y0: number;
  y1: number;
  /** While the cost around one agent is added up: the bridge to that agent. */
  via: Span | null;
};
type Span = {
  index: number;
  a: Body;
  b: Body;
  /** Calls from a to b and from b to a. */
  there: Islands2Call | null;
  back: Islands2Call | null;
  /** 1: only a calls b, 0: both call each other. */
  dir: number;
  /** Half the width of the land the bridge takes. */
  half: number;
  /** Half the width of the swell under the call count. */
  pill: number;
  weight: number;
  ux: number;
  uy: number;
  length: number;
  /** Sea the bridge must span to hold its count. */
  need: number;
  /** Centre of the call count, and half the box kept free for it. */
  px: number;
  py: number;
  boxX: number;
  boxY: number;
  /** How far the count is from a place on a row or halfway between. */
  off: number;
  x0: number;
  x1: number;
  y0: number;
  y1: number;
  /** How far from its centre line the bridge matters to anything else. */
  wide: number;
};

function makeRandom(seed: number) {
  let state = seed;
  return () => {
    state = (state * 48271) % 2147483647;
    return state / 2147483647;
  };
}

function pointToSegment(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): number {
  const dx = bx - ax;
  const dy = by - ay;
  const length = dx * dx + dy * dy;
  const t =
    length > 0
      ? Math.min(1, Math.max(0, ((px - ax) * dx + (py - ay) * dy) / length))
      : 0;
  const x = px - ax - t * dx;
  const y = py - ay - t * dy;
  return Math.sqrt(x * x + y * y);
}

function pointToRect(
  px: number,
  py: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
): number {
  const dx = Math.max(x0 - px, 0, px - x1);
  const dy = Math.max(y0 - py, 0, py - y1);
  return Math.sqrt(dx * dx + dy * dy);
}

/**
 * How far a rectangle would have to move, straight up, down, left or right, to be clear of a
 * segment that enters it. 0 when the segment stays outside.
 */
function segmentIntoRect(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
): number {
  const dx = bx - ax;
  const dy = by - ay;
  let from = 0;
  let to = 1;
  if (dx === 0) {
    if (ax <= x0 || ax >= x1) {
      return 0;
    }
  } else {
    const first = (x0 - ax) / dx;
    const second = (x1 - ax) / dx;
    from = Math.max(from, Math.min(first, second));
    to = Math.min(to, Math.max(first, second));
  }
  if (dy === 0) {
    if (ay <= y0 || ay >= y1) {
      return 0;
    }
  } else {
    const first = (y0 - ay) / dy;
    const second = (y1 - ay) / dy;
    from = Math.max(from, Math.min(first, second));
    to = Math.min(to, Math.max(first, second));
  }
  if (from >= to) {
    return 0;
  }
  const fromX = ax + dx * from;
  const toX = ax + dx * to;
  const fromY = ay + dy * from;
  const toY = ay + dy * to;
  const deep = Math.min(
    Math.max(fromX, toX) - x0,
    x1 - Math.min(fromX, toX),
    Math.max(fromY, toY) - y0,
    y1 - Math.min(fromY, toY),
  );
  return Math.min(deep, DEEP) + DEEPER * Math.max(0, deep - DEEP);
}

function turn(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
): number {
  return (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
}

function segmentsCross(first: Span, second: Span): boolean {
  const { a, b } = first;
  const { a: c, b: d } = second;
  return (
    turn(a.x, a.y, b.x, b.y, c.x, c.y) * turn(a.x, a.y, b.x, b.y, d.x, d.y) <
      0 &&
    turn(c.x, c.y, d.x, d.y, a.x, a.y) * turn(c.x, c.y, d.x, d.y, b.x, b.y) < 0
  );
}

function segmentsApart(first: Span, second: Span): number {
  const { a, b } = first;
  const { a: c, b: d } = second;
  return Math.min(
    pointToSegment(a.x, a.y, c.x, c.y, d.x, d.y),
    pointToSegment(b.x, b.y, c.x, c.y, d.x, d.y),
    pointToSegment(c.x, c.y, a.x, a.y, b.x, b.y),
    pointToSegment(d.x, d.y, a.x, a.y, b.x, b.y),
  );
}

function rectOverlap(
  ax0: number,
  ax1: number,
  ay0: number,
  ay1: number,
  bx0: number,
  bx1: number,
  by0: number,
  by1: number,
): number {
  const x = Math.min(ax1, bx1) - Math.max(ax0, bx0);
  if (x <= 0) {
    return 0;
  }
  const y = Math.min(ay1, by1) - Math.max(ay0, by0);
  return y <= 0 ? 0 : Math.min(x, y);
}

/** How far a swell reaches from its centre along a direction. */
function pillReach(pill: number, ux: number, uy: number): number {
  return Math.min(
    pill / Math.max(Math.abs(ux), 1e-6),
    PILL_HALF / Math.max(Math.abs(uy), 1e-6),
  );
}

/** Derived geometry of a bridge, after one of its ends moved. */
function stretch(span: Span) {
  const { a, b } = span;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const length = Math.sqrt(dx * dx + dy * dy) || 1;
  const ux = dx / length;
  const uy = dy / length;
  span.ux = ux;
  span.uy = uy;
  span.length = length;
  span.x0 = Math.min(a.x, b.x);
  span.x1 = Math.max(a.x, b.x);
  span.y0 = Math.min(a.y, b.y);
  span.y1 = Math.max(a.y, b.y);
  span.off = 0;
  const from = a.r;
  const to = length - b.r;
  if (span.dir === 0) {
    span.need = TWO_WAY_SPAN;
    span.px = (a.x + b.x) / 2;
    span.py = (a.y + b.y) / 2;
    span.boxX = Math.abs(uy) * (BOW / 2) + span.pill;
    span.boxY = Math.abs(ux) * (BOW / 2) + PILL_HALF;
  } else {
    const reach = pillReach(span.pill, ux, uy);
    const head = HEAD_GAP + HEAD;
    span.need = 2 * reach + head + 2 * END;
    span.boxX = span.pill;
    span.boxY = PILL_HALF;
    const ideal = (from + to - head) / 2;
    let at = ideal;
    if (Math.abs(uy) > 1e-6) {
      const low = from + END + reach;
      const high = to - END - reach - head;
      if (high >= low) {
        const row = Math.round((a.y + uy * ideal) / HALF_ROW) * HALF_ROW;
        const snapped = (row - a.y) / uy;
        if (snapped < low) {
          span.off = low - snapped;
        } else if (snapped > high) {
          span.off = snapped - high;
        } else {
          at = snapped;
        }
      }
    }
    span.px = a.x + ux * at;
    span.py = a.y + uy * at;
  }
  span.wide =
    Math.max(span.half + CHANNEL, span.boxX + LABEL_CLEAR, span.boxY + 4) + 1;
}

/** Sets an agent down, as far inside the width as its land and label need. */
function setDown(
  body: Body,
  x: number,
  row: number,
  place: number,
  avail: number,
) {
  const { r, labelWidth } = body;
  const beside = r + LABEL_GAP + labelWidth;
  const above = Math.max(r, labelWidth / 2);
  let low = above;
  let high = avail - above;
  if (place === EAST) {
    low = r;
    high = avail - beside;
  } else if (place === WEST) {
    low = beside;
    high = avail - r;
  }
  const at = high < low ? low : Math.min(high, Math.max(low, x));
  body.x = at;
  body.place = place;
  body.row = row;
  body.labelY = row * ROW;
  body.y = body.labelY;
  if (place === EAST) {
    body.left = at + r + LABEL_GAP;
  } else if (place === WEST) {
    body.left = at - beside;
  } else {
    body.left = Math.round(at - labelWidth / 2);
    body.y =
      body.labelY + (place === NORTH ? 1 : -1) * (LABEL_HALF + LABEL_RISE + r);
  }
  body.right = body.left + labelWidth;
  body.x0 = Math.min(at - r, body.left);
  body.x1 = Math.max(at + r, body.right);
  body.y0 = Math.min(body.y - r, body.labelY - LABEL_HALF);
  body.y1 = Math.max(body.y + r, body.labelY + LABEL_HALF);
  for (const span of body.spans) {
    stretch(span);
  }
}

/**
 * Places every agent. Overlaps count the most, then crossing bridges, then a picture taller
 * than `target`, then long bridges.
 */
function settle(
  bodies: Body[],
  spans: Span[],
  avail: number,
  target: number,
  /** How much a picture taller than `target` counts, next to an overlap as deep. */
  fit: number,
  seed: number,
): { left: number; tall: number } {
  const random = makeRandom(seed);
  const count = bodies.length;
  let soft = 0;
  let blocked = 0;
  let penalty = 1;
  let over = OVER;
  // In a wide box a bridge may run sideways at less cost, so the picture fills the box.
  const flat = Math.min(1, Math.max(FLAT, target / Math.max(1, avail)));

  const put = (body: Body, x: number, row: number, place: number) =>
    setDown(body, x, row, place, avail);

  /** The row a label takes when the land is to stay at a height. */
  const rowFor = (y: number, r: number, place: number) => {
    let labelY = y;
    if (place === NORTH) {
      labelY = y - LABEL_HALF - LABEL_RISE - r;
    } else if (place === SOUTH) {
      labelY = y + LABEL_HALF + LABEL_RISE + r;
    }
    return Math.round(labelY / ROW);
  };

  /** Overlap of a label with land that is not its own. */
  const labelOnLand = (label: Body, land: Body): number => {
    const reach = land.r + LABEL_CLEAR;
    if (Math.abs(label.labelY - land.y) >= LABEL_HALF + reach) {
      return 0;
    }
    const gap = pointToRect(
      land.x,
      land.y,
      label.left,
      label.labelY - LABEL_HALF,
      label.right,
      label.labelY + LABEL_HALF,
    );
    return gap < reach ? reach - gap : 0;
  };

  const pair = (first: Body, second: Body): number => {
    if (
      second.x0 > first.x1 + FAR ||
      second.x1 < first.x0 - FAR ||
      second.y0 > first.y1 + FAR ||
      second.y1 < first.y0 - FAR
    ) {
      return 0;
    }
    let hard = 0;
    const dx = second.x - first.x;
    const dy = second.y - first.y;
    const via = second.via;
    let sea = first.group === second.group ? SEA : GROUP_SEA;
    if (via !== null) {
      sea = via.need;
    }
    const least = first.r + second.r + sea;
    if (Math.abs(dx) < least && Math.abs(dy) < least) {
      const apart = Math.sqrt(dx * dx + dy * dy);
      if (apart < least) {
        hard += least - apart;
      }
    }
    hard += labelOnLand(first, second) + labelOnLand(second, first);
    if (first.labelY === second.labelY) {
      const across =
        Math.min(first.right, second.right) -
        Math.max(first.left, second.left) +
        LABEL_ROOM;
      if (across > 0) {
        hard += GLYPHS * across;
      }
    }
    if (first.group !== second.group) {
      const gapX = Math.max(0, second.x0 - first.x1, first.x0 - second.x1);
      const gapY = Math.max(0, second.y0 - first.y1, first.y0 - second.y1);
      const gap = Math.sqrt(gapX * gapX + gapY * gapY);
      if (gap < SPREAD) {
        soft += (SPREAD_WEIGHT * (SPREAD - gap) * (SPREAD - gap)) / SPREAD;
      }
    }
    return hard;
  };

  /** A bridge, or the count on it, too close to an agent it does not join, or to any label. */
  const spanOnBody = (span: Span, body: Body): number => {
    const wide = span.wide;
    if (
      body.x0 > span.x1 + wide ||
      body.x1 < span.x0 - wide ||
      body.y0 > span.y1 + wide ||
      body.y1 < span.y0 - wide
    ) {
      return 0;
    }
    let hard = 0;
    const { a, b } = span;
    const own = body === a || body === b;
    if (!own) {
      const reach = body.r + span.half + CHANNEL;
      if (
        body.x > span.x0 - reach &&
        body.x < span.x1 + reach &&
        body.y > span.y0 - reach &&
        body.y < span.y1 + reach
      ) {
        const gap = pointToSegment(body.x, body.y, a.x, a.y, b.x, b.y);
        if (gap < reach) {
          hard += reach - gap;
        }
      }
      const room = body.r + LABEL_CLEAR;
      const beside = pointToRect(
        body.x,
        body.y,
        span.px - span.boxX,
        span.py - span.boxY,
        span.px + span.boxX,
        span.py + span.boxY,
      );
      if (beside < room) {
        hard += room - beside;
      }
    }
    const top = body.labelY - LABEL_HALF;
    const bottom = body.labelY + LABEL_HALF;
    if (own && span.dir === 0) {
      // Its own pair of bridges bows around the middle line; each is checked as two straight parts.
      const clear = span.half - BOW / 2 + LABEL_CLEAR;
      for (const side of [-1, 1]) {
        const midX = (a.x + b.x) / 2 - side * span.uy * (BOW / 2);
        const midY = (a.y + b.y) / 2 + side * span.ux * (BOW / 2);
        for (const end of [a, b]) {
          hard += segmentIntoRect(
            end.x,
            end.y,
            midX,
            midY,
            body.left - clear,
            top - clear,
            body.right + clear,
            bottom + clear,
          );
        }
      }
    } else {
      const clear = span.half + LABEL_CLEAR;
      hard += segmentIntoRect(
        a.x,
        a.y,
        b.x,
        b.y,
        body.left - clear,
        top - clear,
        body.right + clear,
        bottom + clear,
      );
    }
    hard +=
      GLYPHS *
      rectOverlap(
        span.px - span.boxX - LABEL_CLEAR,
        span.px + span.boxX + LABEL_CLEAR,
        span.py - span.boxY - 2,
        span.py + span.boxY + 2,
        body.left,
        body.right,
        top,
        bottom,
      );
    return hard;
  };

  /** The count of one bridge under another bridge. */
  const countUnderSpan = (counted: Span, span: Span): number => {
    const clear = span.half + 3;
    return segmentIntoRect(
      span.a.x,
      span.a.y,
      span.b.x,
      span.b.y,
      counted.px - counted.boxX - clear,
      counted.py - counted.boxY - clear,
      counted.px + counted.boxX + clear,
      counted.py + counted.boxY + clear,
    );
  };

  const spanOnSpan = (first: Span, second: Span): number => {
    const wide = first.wide + second.wide;
    if (
      first.x1 < second.x0 - wide ||
      first.x0 > second.x1 + wide ||
      first.y1 < second.y0 - wide ||
      first.y0 > second.y1 + wide
    ) {
      return 0;
    }
    let hard = 0;
    const joined =
      first.a === second.a ||
      first.a === second.b ||
      first.b === second.a ||
      first.b === second.b;
    if (!joined) {
      if (segmentsCross(first, second)) {
        // Bridges that cross at a flat angle read as one.
        const sine = Math.abs(first.ux * second.uy - first.uy * second.ux);
        soft += CROSSING * (1 + Math.max(0, 0.7 - sine));
      } else {
        const reach = first.half + second.half + CHANNEL;
        const gap = segmentsApart(first, second);
        if (gap < reach) {
          hard += reach - gap;
        }
      }
    }
    hard += countUnderSpan(first, second) + countUnderSpan(second, first);
    hard +=
      GLYPHS *
      rectOverlap(
        first.px - first.boxX - 3,
        first.px + first.boxX + 3,
        first.py - first.boxY - 2,
        first.py + first.boxY + 2,
        second.px - second.boxX,
        second.px + second.boxX,
        second.py - second.boxY,
        second.py + second.boxY,
      );
    return hard;
  };

  /** Everything in the cost that depends on where one agent is; `blocked` is its overlap. */
  const around = (body: Body): number => {
    soft = 0;
    let hard = 0;
    for (const span of body.spans) {
      (span.a === body ? span.b : span.a).via = span;
    }
    const left = body.x0 - FAR;
    const right = body.x1 + FAR;
    const top = body.y0 - FAR;
    const bottom = body.y1 + FAR;
    for (const other of bodies) {
      if (
        other !== body &&
        other.x0 < right &&
        other.x1 > left &&
        other.y0 < bottom &&
        other.y1 > top
      ) {
        hard += pair(body, other);
      }
    }
    for (const span of body.spans) {
      (span.a === body ? span.b : span.a).via = null;
      const across = (span.b.x - span.a.x) * flat;
      const down = span.b.y - span.a.y;
      soft +=
        span.weight *
          Math.max(
            0,
            Math.sqrt(across * across + down * down) - span.a.r - span.b.r,
          ) +
        SNAP * Math.min(span.off, 24);
      const wide = span.wide;
      const x0 = span.x0 - wide;
      const x1 = span.x1 + wide;
      const y0 = span.y0 - wide;
      const y1 = span.y1 + wide;
      for (const other of bodies) {
        if (other.x0 < x1 && other.x1 > x0 && other.y0 < y1 && other.y1 > y0) {
          hard += spanOnBody(span, other);
        }
      }
      for (const next of spans) {
        const more = next.wide;
        if (
          next !== span &&
          next.x0 < x1 + more &&
          next.x1 > x0 - more &&
          next.y0 < y1 + more &&
          next.y1 > y0 - more &&
          !((next.a === body || next.b === body) && next.index < span.index)
        ) {
          hard += spanOnSpan(span, next);
        }
      }
    }
    for (const span of spans) {
      const wide = span.wide;
      if (
        span.x0 < body.x1 + wide &&
        span.x1 > body.x0 - wide &&
        span.y0 < body.y1 + wide &&
        span.y1 > body.y0 - wide &&
        span.a !== body &&
        span.b !== body
      ) {
        hard += spanOnBody(span, body);
      }
    }
    blocked = hard;
    return hard * penalty + soft;
  };

  /** Height of the picture and how far its weight sits from its middle. */
  const frame = (): number => {
    let top = Infinity;
    let bottom = -Infinity;
    let left = Infinity;
    let right = -Infinity;
    let mass = 0;
    let massX = 0;
    let massY = 0;
    for (const body of bodies) {
      top = Math.min(top, body.y0);
      bottom = Math.max(bottom, body.y1);
      left = Math.min(left, body.x0);
      right = Math.max(right, body.x1);
      const area = (body.x1 - body.x0) * (body.y1 - body.y0);
      mass += area;
      massX += (area * (body.x0 + body.x1)) / 2;
      massY += (area * (body.y0 + body.y1)) / 2;
    }
    const tall = bottom - top;
    return (
      over * Math.max(0, tall - target) +
      TALL * tall +
      LEAN *
        (Math.abs(massX / mass - (left + right) / 2) +
          Math.abs(massY / mass - (top + bottom) / 2))
    );
  };

  /** Overlaps left in the whole picture. */
  const overlaps = (): number => {
    let hard = 0;
    bodies.forEach((body, index) => {
      for (const span of body.spans) {
        (span.a === body ? span.b : span.a).via = span;
      }
      for (const other of bodies.slice(index + 1)) {
        hard += pair(body, other);
      }
      for (const span of body.spans) {
        (span.a === body ? span.b : span.a).via = null;
      }
    });
    for (const span of spans) {
      for (const other of bodies) {
        hard += spanOnBody(span, other);
      }
      for (const next of spans) {
        if (next.index > span.index) {
          hard += spanOnSpan(span, next);
        }
      }
    }
    return hard;
  };

  // A first picture from the calls alone: agents a call apart sit close, the rest further off.
  const hops = bodies.map((body) => {
    const found = new Map<Body, number>([[body, 0]]);
    const queue = [body];
    for (const next of queue) {
      for (const span of next.spans) {
        const other = span.a === next ? span.b : span.a;
        if (!found.has(other)) {
          found.set(other, (found.get(next) ?? 0) + 1);
          queue.push(other);
        }
      }
    }
    return bodies.map((other) => found.get(other) ?? LOOSE_HOPS);
  });
  bodies.forEach((body, index) => {
    const angle = index * 2.399963;
    const reach = Math.sqrt(index + 0.5);
    body.x = Math.cos(angle) * reach;
    body.y = Math.sin(angle) * reach;
  });
  for (let pass = 0; pass < 150 && count > 1; pass++) {
    const moved = bodies.map((body, index) => {
      const ideal = hops[index] ?? [];
      let x = 0;
      let y = 0;
      let weight = 0;
      bodies.forEach((other, at) => {
        if (other === body) {
          return;
        }
        const hop = ideal[at] ?? LOOSE_HOPS;
        const pull = 1 / (hop * hop);
        const dx = body.x - other.x;
        const dy = body.y - other.y;
        const apart = Math.sqrt(dx * dx + dy * dy) || 0.001;
        x += pull * (other.x + (hop * dx) / apart);
        y += pull * (other.y + (hop * dy) / apart);
        weight += pull;
      });
      return { x: x / weight, y: y / weight };
    });
    bodies.forEach((body, index) => {
      body.x = moved[index]?.x ?? 0;
      body.y = moved[index]?.y ?? 0;
    });
  }
  // Its long side lies along the box.
  const meanX = bodies.reduce((sum, body) => sum + body.x, 0) / count;
  const meanY = bodies.reduce((sum, body) => sum + body.y, 0) / count;
  let xx = 0;
  let yy = 0;
  let xy = 0;
  for (const body of bodies) {
    xx += (body.x - meanX) * (body.x - meanX);
    yy += (body.y - meanY) * (body.y - meanY);
    xy += (body.x - meanX) * (body.y - meanY);
  }
  const lie = Math.atan2(2 * xy, xx - yy) / 2;
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const body of bodies) {
    const x = body.x - meanX;
    const y = body.y - meanY;
    body.x = x * Math.cos(lie) + y * Math.sin(lie);
    body.y = y * Math.cos(lie) - x * Math.sin(lie);
    minX = Math.min(minX, body.x);
    maxX = Math.max(maxX, body.x);
    minY = Math.min(minY, body.y);
    maxY = Math.max(maxY, body.y);
  }
  const startTall = target * START_ROOM;
  const spots = bodies.map((body) => ({
    body,
    x: maxX > minX ? ((body.x - minX) / (maxX - minX)) * avail : avail / 2,
    y: maxY > minY ? ((body.y - minY) / (maxY - minY)) * startTall : 0,
  }));
  for (const spot of spots) {
    // The label starts on the side with fewer of the agents it shares a bridge with.
    const lean = spot.body.spans.reduce((sum, span) => {
      const other = span.a === spot.body ? span.b : span.a;
      return (
        sum + Math.sign((spots.find((s) => s.body === other)?.x ?? 0) - spot.x)
      );
    }, 0);
    put(
      spot.body,
      STEP * Math.round(spot.x / STEP),
      Math.round(spot.y / ROW),
      lean > 0 ? WEST : EAST,
    );
  }

  const search = (
    steps: number,
    hot: number,
    cold: number,
    lenient: number,
    strict: number,
  ) => {
    let outer = frame();
    for (let step = 0; step < steps; step++) {
      const done = step / steps;
      const heat = hot * (cold / hot) ** done;
      penalty = lenient * (strict / lenient) ** done;
      over = Math.max(OVER, fit * penalty);
      const body = bodies[Math.floor(random() * count)];
      if (!body) {
        continue;
      }
      const kind = random();
      const was = { x: body.x, row: body.row, place: body.place };
      let partner: Body | null = null;
      let partnerWas = was;
      let delta = -around(body);
      if (kind < 0.5) {
        const far = random() < 0.3 ? 4 : 1;
        put(
          body,
          body.x + STEP * Math.round((random() * 2 - 1) * 10 * far),
          body.row + Math.round((random() * 2 - 1) * 1.6 * far),
          body.place,
        );
      } else if (kind < 0.7) {
        // The label moves, the land stays.
        const place = PLACES[Math.floor(random() * 4)] ?? EAST;
        put(body, body.x, rowFor(body.y, body.r, place), place);
      } else if (kind < 0.92 && body.spans.length > 0) {
        // Next to an agent it shares a bridge with.
        const span = body.spans[Math.floor(random() * body.spans.length)];
        const near = span && (span.a === body ? span.b : span.a);
        if (span && near) {
          const angle = random() * 2 * Math.PI;
          const reach = body.r + near.r + span.need + random() * 50;
          const place = PLACES[Math.floor(random() * 4)] ?? EAST;
          put(
            body,
            STEP * Math.round((near.x + Math.cos(angle) * reach) / STEP),
            rowFor(near.y + Math.sin(angle) * reach, body.r, place),
            place,
          );
        }
      } else {
        partner = bodies[Math.floor(random() * count)] ?? null;
        if (partner === body) {
          partner = null;
        }
        if (partner) {
          partnerWas = {
            x: partner.x,
            row: partner.row,
            place: partner.place,
          };
          put(
            body,
            partner.x,
            rowFor(partner.y, body.r, body.place),
            body.place,
          );
        }
      }
      delta += around(body);
      if (partner) {
        delta -= around(partner);
        put(
          partner,
          was.x,
          rowFor(was.row * ROW, partner.r, partner.place),
          partner.place,
        );
        delta += around(partner);
      }
      const next = frame();
      delta += next - outer;
      if (delta <= 0 || random() < Math.exp(-delta / heat)) {
        outer = next;
      } else {
        if (partner) {
          put(partner, partnerWas.x, partnerWas.row, partnerWas.place);
        }
        put(body, was.x, was.row, was.place);
      }
    }
  };

  /** Each agent that overlaps something takes the best place near where it is. */
  const mend = () => {
    penalty = 2000;
    over = Math.max(OVER, fit * penalty);
    let before = Infinity;
    for (let pass = 0; pass < MEND_PASSES; pass++) {
      let left = 0;
      for (const body of bodies) {
        let best = {
          cost: around(body) + frame(),
          x: body.x,
          row: body.row,
          place: body.place,
        };
        if (blocked < 0.5) {
          continue;
        }
        left += 1;
        const { x, y, r } = body;
        for (const place of PLACES) {
          for (let rows = -1; rows <= 1; rows++) {
            for (let across = -9; across <= 9; across++) {
              put(
                body,
                x + across * 2 * STEP,
                rowFor(y, r, place) + rows,
                place,
              );
              const cost = around(body) + frame();
              if (cost < best.cost) {
                best = { cost, x: body.x, row: body.row, place };
              }
            }
          }
        }
        put(body, best.x, best.row, best.place);
      }
      const now = left === 0 ? 0 : overlaps();
      if (now <= CLEAN || now > before - 1) {
        break;
      }
      before = now;
    }
  };

  const steps = Math.min(STEPS_MOST, STEPS_EACH * count);
  search(steps, 60, 1.5, 6, 80);
  search(Math.round(steps / 3), 1.5, 0.2, 80, 600);
  mend();
  // Whatever still overlaps gets shaken loose, round by round; the best round stays.
  let left = overlaps();
  let kept = bodies.map(({ x, row, place }) => ({ x, row, place }));
  const rounds = count <= TRIES_UP_TO ? ROUNDS : 0;
  for (let again = 0; again < rounds && left > CLEAN; again++) {
    search(Math.round(steps / 4), 10, 0.3, 40, 1500);
    mend();
    const now = overlaps();
    if (now < left) {
      left = now;
      kept = bodies.map(({ x, row, place }) => ({ x, row, place }));
    }
  }
  let top = Infinity;
  let bottom = -Infinity;
  bodies.forEach((body, index) => {
    const spot = kept[index];
    if (spot) {
      put(body, spot.x, spot.row, spot.place);
    }
    top = Math.min(top, body.y0);
    bottom = Math.max(bottom, body.y1);
  });
  return { left, tall: bottom - top };
}

const round = (value: number) => Math.round(value * 10) / 10;

/** A triangle with its tip at a point, pointing along a direction. */
function arrowhead(x: number, y: number, ux: number, uy: number): string {
  const backX = x - ux * HEAD;
  const backY = y - uy * HEAD;
  return (
    "M" +
    round(x) +
    " " +
    round(y) +
    "L" +
    round(backX - uy * HEAD_HALF) +
    " " +
    round(backY + ux * HEAD_HALF) +
    "L" +
    round(backX + uy * HEAD_HALF) +
    " " +
    round(backY - ux * HEAD_HALF) +
    "Z"
  );
}

export function layoutIslands2({
  agents,
  calls,
  width,
  height,
}: {
  agents: Islands2Agent[];
  calls: Islands2Call[];
  /** Inner size of the box. */
  width: number;
  height: number;
}): Islands2Layout {
  const avail = Math.max(0, width - 2 * PAD);
  const maxTraces = Math.max(0, ...agents.map((agent) => agent.traces ?? 0));
  const bodies: Body[] = agents.map((agent) => {
    const share = maxTraces > 0 ? (agent.traces ?? 0) / maxTraces : 0;
    return {
      name: agent.name,
      r: Math.round(
        Math.sqrt(R_MIN * R_MIN + (R_MAX * R_MAX - R_MIN * R_MIN) * share),
      ),
      nameWidth: agent.nameWidth,
      labelWidth:
        agent.nameWidth +
        (agent.countWidth > 0 ? COUNT_GAP + agent.countWidth : 0),
      group: 0,
      spans: [],
      x: 0,
      y: 0,
      place: EAST,
      row: 0,
      labelY: 0,
      left: 0,
      right: 0,
      x0: 0,
      x1: 0,
      y0: 0,
      y1: 0,
      via: null,
    };
  });
  if (bodies.length === 0) {
    return { width, height, nodes: [], bridges: [] };
  }
  const byName = new Map(bodies.map((body) => [body.name, body]));

  const maxCount = Math.max(1, ...calls.map((call) => call.count));
  const widthOf = (call: Islands2Call) =>
    BRIDGE_MIN + ((BRIDGE_MAX - BRIDGE_MIN) * call.count) / maxCount;
  const spans: Span[] = [];
  const spanOf = new Map<string, Span>();
  for (const call of calls) {
    const from = byName.get(call.from);
    const to = byName.get(call.to);
    if (!from || !to || from === to) {
      continue;
    }
    const known = spanOf.get(call.to + "\n" + call.from);
    if (known) {
      known.back = known.back ?? call;
      continue;
    }
    if (spanOf.has(call.from + "\n" + call.to)) {
      continue;
    }
    const span: Span = {
      index: spans.length,
      a: from,
      b: to,
      there: call,
      back: null,
      dir: 1,
      half: 0,
      pill: 0,
      weight: 1,
      ux: 1,
      uy: 0,
      length: 1,
      need: 0,
      px: 0,
      py: 0,
      boxX: 0,
      boxY: 0,
      off: 0,
      x0: 0,
      x1: 0,
      y0: 0,
      y1: 0,
      wide: 0,
    };
    spans.push(span);
    spanOf.set(call.from + "\n" + call.to, span);
    from.spans.push(span);
    to.spans.push(span);
  }
  for (const span of spans) {
    const both = [span.there, span.back].flatMap((call) => call ?? []);
    span.dir = span.back ? 0 : 1;
    span.half = Math.max(...both.map(widthOf)) / 2 + (span.back ? BOW / 2 : 0);
    span.pill = Math.max(...both.map((call) => call.labelWidth)) / 2 + PILL_PAD;
    span.weight =
      1 + both.reduce((sum, call) => sum + call.count, 0) / maxCount;
  }

  // Agents joined by calls share a group.
  let groups = 0;
  const seen = new Set<Body>();
  for (const body of bodies) {
    if (seen.has(body)) {
      continue;
    }
    const queue = [body];
    seen.add(body);
    for (const next of queue) {
      next.group = groups;
      for (const span of next.spans) {
        const other = span.a === next ? span.b : span.a;
        if (!seen.has(other)) {
          seen.add(other);
          queue.push(other);
        }
      }
    }
    groups += 1;
  }

  // The height to aim for: the box, or what the agents and bridges need at the least.
  const ground =
    bodies.reduce(
      (sum, body) =>
        sum +
        (2 * body.r + LABEL_GAP + body.labelWidth + LABEL_ROOM) *
          (Math.max(2 * body.r, 2 * LABEL_HALF) + 6),
      0,
    ) +
    spans.reduce(
      (sum, span) => sum + BRIDGE_ROOM * 2 * (span.half + CHANNEL),
      0,
    );
  const target = Math.max(
    height - 2 * PAD,
    Math.round((ground * CROWDING) / Math.max(1, avail)),
  );
  let best: { score: number; spots: number[][] } | null = null;
  const tries = bodies.length <= TRIES_UP_TO ? TRIES : 1;
  for (let attempt = 0; attempt < tries; attempt++) {
    const { left, tall } = settle(
      bodies,
      spans,
      avail,
      target,
      target > height - 2 * PAD ? 0 : FIT,
      1789 + attempt,
    );
    const score =
      (left > CLEAN ? 1000 + left : 0) + Math.max(0, Math.ceil(tall) - target);
    if (best === null || score < best.score) {
      best = {
        score,
        spots: bodies.map((body) => [body.x, body.row, body.place]),
      };
    }
    if (score <= 0) {
      break;
    }
  }
  bodies.forEach((body, index) => {
    const [x, row, place] = best?.spots[index] ?? [];
    if (x !== undefined && row !== undefined && place !== undefined) {
      setDown(body, x, row, place, avail);
    }
  });

  let top = Infinity;
  let bottom = -Infinity;
  let left = Infinity;
  let right = -Infinity;
  for (const body of bodies) {
    top = Math.min(top, body.y0);
    bottom = Math.max(bottom, body.y1);
    left = Math.min(left, body.x0);
    right = Math.max(right, body.x1);
  }
  const total = {
    width: Math.max(width, Math.ceil(right - left) + 2 * PAD),
    height: Math.max(height, Math.ceil(bottom - top) + 2 * PAD),
  };
  const dx = Math.round((total.width - (right - left)) / 2 - left);
  const dy = Math.round((total.height - (bottom - top)) / 2 - top);

  const layout: Islands2Layout = { ...total, nodes: [], bridges: [] };
  for (const body of bodies) {
    layout.nodes.push({
      name: body.name,
      x: body.x + dx,
      y: body.y + dy,
      r: body.r,
      nameX: body.left + dx,
      countX: body.left + dx + body.nameWidth + COUNT_GAP,
      labelY: body.labelY + dy,
      left: body.left + dx,
      right: body.right + dx,
    });
  }
  for (const span of spans) {
    const { a, b } = span;
    if (span.dir !== 0 && span.there) {
      const px = span.px + dx;
      const py = span.py + dy;
      const tip = pillReach(span.pill, span.ux, span.uy) + HEAD_GAP + HEAD;
      layout.bridges.push({
        from: a.name,
        to: b.name,
        d:
          "M" +
          (a.x + dx) +
          " " +
          (a.y + dy) +
          "L" +
          (b.x + dx) +
          " " +
          (b.y + dy),
        width: round(widthOf(span.there)),
        swell: {
          x: round(px - span.pill),
          y: round(py - PILL_HALF),
          width: round(2 * span.pill),
          height: 2 * PILL_HALF,
        },
        number: { x: round(px), y: round(py) },
        head: arrowhead(
          px + span.ux * tip,
          py + span.uy * tip,
          span.ux,
          span.uy,
        ),
      });
      continue;
    }
    // Two bridges that bow apart, each on the right of its way.
    for (const call of [span.there, span.back]) {
      if (!call) {
        continue;
      }
      const sign = call === span.there ? 1 : -1;
      const from = sign > 0 ? a : b;
      const to = sign > 0 ? b : a;
      const ux = span.ux * sign;
      const uy = span.uy * sign;
      const fx = from.x + dx;
      const fy = from.y + dy;
      const tx = to.x + dx;
      const ty = to.y + dy;
      const pill = call.labelWidth / 2 + PILL_PAD;
      const t = 0.5 - (HEAD_GAP + HEAD) / 2 / span.length;
      const bow = BOW * 2 * t * (1 - t);
      const px = fx + (tx - fx) * t - uy * bow;
      const py = fy + (ty - fy) * t + ux * bow;
      const tip = pillReach(pill, ux, uy) + HEAD_GAP + HEAD;
      layout.bridges.push({
        from: from.name,
        to: to.name,
        d:
          "M" +
          fx +
          " " +
          fy +
          "Q" +
          round((fx + tx) / 2 - uy * BOW) +
          " " +
          round((fy + ty) / 2 + ux * BOW) +
          " " +
          tx +
          " " +
          ty,
        width: round(widthOf(call)),
        swell: {
          x: round(px - pill),
          y: round(py - PILL_HALF),
          width: round(2 * pill),
          height: 2 * PILL_HALF,
        },
        number: { x: round(px), y: round(py) },
        head: arrowhead(px + ux * tip, py + uy * tip, ux, uy),
      });
    }
  }
  return layout;
}
