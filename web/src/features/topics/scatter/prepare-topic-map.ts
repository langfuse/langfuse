import type { RouterOutputs } from "@/src/utils/api";
import { topicColor, UNASSIGNED_SWATCH_COLOR } from "../topic-map-colors";

export type MapData = Pick<
  RouterOutputs["topics"]["map"],
  "points" | "missingSummaryCount" | "unpositionedCount"
>;
export type MapTopic = {
  id: string;
  name: string;
  description?: string;
  /** A CSS color; topics without one take the map's own palette. */
  color?: string;
};
export type Bounds = { minX: number; maxX: number; minY: number; maxY: number };
export type Camera = { x: number; y: number; zoom: number };
export type Size = { width: number; height: number };
export type MapPoint = MapData["points"][number] & {
  groupId: string;
  color: string;
  depth: number;
};
type MapZone = {
  id: string;
  name: string;
  description: string;
  color: string;
  points: MapPoint[];
  bounds: Bounds;
  x: number;
  y: number;
  /** The member nearest the center, where the label sits so it stays on the cluster. */
  anchor: { x: number; y: number };
  /** The topic's core overlaps a larger topic's, so its name waits until zoomed in. */
  overlapsLarger: boolean;
  countLabel: string;
  shareLabel: string;
};
export type TopicMapModel = {
  points: MapPoint[];
  zones: MapZone[];
  bounds: Bounds;
  pointById: Map<string, MapPoint>;
  populationLabel: string;
};

export type MapPosition = { x: number; y: number };
type MapRectangle = MapPosition & { width: number; height: number };
type TopicMapNode = {
  point: MapPoint;
  matchesFilters: boolean;
  center: MapPosition;
  worldPosition: MapPosition;
  rect: MapRectangle;
};
export type TopicMapNodeFrame = {
  model: TopicMapModel;
  camera: Camera;
  size: Size;
  pointer: MapPosition;
  readingTopic: string | null;
  matchingTraceIds: ReadonlySet<string> | undefined;
  zones: TopicMapModel["zones"];
  nodes: TopicMapNode[];
  nodeById: ReadonlyMap<string, TopicMapNode>;
};

const emptyBounds = { minX: -0.5, maxX: 0.5, minY: -0.5, maxY: 0.5 };
function pointBounds(points: { x: number; y: number }[]): Bounds {
  if (points.length === 0) return emptyBounds;
  let minX = Infinity,
    maxX = -Infinity,
    minY = Infinity,
    maxY = -Infinity;
  for (const point of points) {
    minX = Math.min(minX, point.x);
    maxX = Math.max(maxX, point.x);
    minY = Math.min(minY, point.y);
    maxY = Math.max(maxY, point.y);
  }
  return { minX, maxX, minY, maxY };
}

/** @internal */
export function baseScale(bounds: Bounds, size: Size) {
  return Math.min(
    Math.max(size.width - 100, 1) / Math.max(bounds.maxX - bounds.minX, 0.1),
    Math.max(size.height - 100, 1) / Math.max(bounds.maxY - bounds.minY, 0.1),
  );
}

export function fitCamera(bounds: Bounds, whole: Bounds, size: Size): Camera {
  return {
    x: (bounds.minX + bounds.maxX) / 2,
    y: (bounds.minY + bounds.maxY) / 2,
    zoom: Math.min(
      32,
      Math.max(0.4, baseScale(bounds, size) / baseScale(whole, size)),
    ),
  };
}

/** @knipignore Shared projection for geometry tests and plot interaction stories. */
export function screenPoint(
  point: { x: number; y: number },
  camera: Camera,
  bounds: Bounds,
  size: Size,
) {
  const scale = baseScale(bounds, size) * camera.zoom;
  return {
    x: size.width / 2 + (point.x - camera.x) * scale,
    y: size.height / 2 - (point.y - camera.y) * scale,
  };
}

export function zoomCamera(
  camera: Camera,
  levels: number,
  anchor: { x: number; y: number },
  bounds: Bounds,
  size: Size,
): Camera {
  const zoom = Math.min(128, Math.max(0.4, camera.zoom * 2 ** levels));
  const before = baseScale(bounds, size) * camera.zoom;
  const after = baseScale(bounds, size) * zoom;
  const dx = (anchor.x - 0.5) * size.width;
  const dy = (anchor.y - 0.5) * size.height;
  return {
    x: camera.x + dx / before - dx / after,
    y: camera.y - dy / before + dy / after,
    zoom,
  };
}

export function panCamera(
  camera: Camera,
  dx: number,
  dy: number,
  bounds: Bounds,
  size: Size,
): Camera {
  const scale = baseScale(bounds, size) * camera.zoom;
  return { ...camera, x: camera.x - dx / scale, y: camera.y + dy / scale };
}

function visualDepth(id: string) {
  let hash = 0;
  for (let i = 0; i < id.length; i++)
    hash = (hash * 31 + id.charCodeAt(i)) % 1000003;
  return (hash % 1000) / 1000;
}

export function prepareTopicMap(
  data: MapData,
  topics: MapTopic[],
): TopicMapModel {
  const known = new Map(
    topics.map((topic, i) => [
      topic.id,
      { ...topic, color: topic.color ?? topicColor(i) },
    ]),
  );
  const points: MapPoint[] = data.points.map((point) => ({
    ...point,
    groupId:
      point.outcome === "unassigned"
        ? "awaiting_map"
        : (point.topicId ?? "outliers"),
    color:
      (point.topicId ? known.get(point.topicId)?.color : undefined) ??
      UNASSIGNED_SWATCH_COLOR,
    // This is decorative depth, independent of embedding distance or quality.
    depth: visualDepth(point.traceId),
  }));
  const grouped = new Map<string, MapPoint[]>();
  for (const point of points) {
    const group = grouped.get(point.groupId) ?? [];
    group.push(point);
    grouped.set(point.groupId, group);
  }
  const zones = Array.from(grouped, ([id, members]): MapZone => {
    const topic = known.get(id);
    const center = {
      x: members.reduce((sum, p) => sum + p.x, 0) / members.length,
      y: members.reduce((sum, p) => sum + p.y, 0) / members.length,
    };
    let description =
      topic?.description?.trim() ||
      "No description is available for this topic.";
    if (id === "outliers")
      description = "Summaries outside the discovered topics.";
    if (id === "awaiting_map")
      description = "These summaries have no current assignment.";
    return {
      id,
      name:
        topic?.name ??
        (id === "awaiting_map" ? "Assignment unavailable" : "Unassigned"),
      description,
      color: topic?.color ?? UNASSIGNED_SWATCH_COLOR,
      points: members,
      bounds: pointBounds(members),
      ...center,
      anchor: nearestPoint(members, center),
      overlapsLarger: false,
      countLabel: `${members.length.toLocaleString()} mapped traces`,
      shareLabel: `${Math.round((members.length / Math.max(points.length, 1)) * 100)}% of map`,
    };
  }).sort((a, b) => b.points.length - a.points.length);
  markOverlappingTopics(zones);
  return {
    points,
    zones,
    bounds: pointBounds(points),
    pointById: new Map(points.map((p) => [p.traceId, p])),
    populationLabel: `${points.length.toLocaleString()} mapped traces`,
  };
}

const isTopicZone = (id: string) => id !== "outliers" && id !== "awaiting_map";

function nearestPoint(points: MapPoint[], center: { x: number; y: number }) {
  let best = points[0]!;
  let bestDistance = Infinity;
  for (const point of points) {
    const distance = (point.x - center.x) ** 2 + (point.y - center.y) ** 2;
    if (distance < bestDistance) [best, bestDistance] = [point, distance];
  }
  return { x: best.x, y: best.y };
}

/** Median member distance to the center, so a few strays don't inflate the core. */
function coreRadius(zone: MapZone) {
  const distances = zone.points
    .map((point) => Math.hypot(point.x - zone.x, point.y - zone.y))
    .sort((a, b) => a - b);
  return distances[Math.floor(distances.length / 2)] ?? 0;
}

/**
 * Flags topics whose core sits inside a larger topic's. Zoom scales distances and
 * radii alike, so this is decided once per map. Zones arrive largest first.
 */
function markOverlappingTopics(zones: MapZone[]) {
  const cores: { zone: MapZone; radius: number }[] = [];
  for (const zone of zones) {
    if (!isTopicZone(zone.id)) continue;
    const radius = coreRadius(zone);
    zone.overlapsLarger = cores.some(
      (larger) =>
        Math.hypot(zone.x - larger.zone.x, zone.y - larger.zone.y) <
        0.5 * (radius + larger.radius),
    );
    cores.push({ zone, radius });
  }
}

function smoothStep(from: number, to: number, value: number) {
  const progress = Math.min(1, Math.max(0, (value - from) / (to - from)));
  return progress * progress * (3 - 2 * progress);
}

export function prepareMapNodes(
  model: TopicMapModel,
  camera: Camera,
  size: Size,
  pointer: MapPosition,
  readingTopic: string | null = null,
  matchingTraceIds?: ReadonlySet<string>,
): TopicMapNodeFrame {
  // Dots stay dots at any zoom; summaries show in the hover card.
  const nodeById = new Map<string, TopicMapNode>();
  const nodes: TopicMapNode[] = [];
  for (const point of model.points) {
    const worldPosition = { x: point.x, y: point.y };
    const projected = screenPoint(worldPosition, camera, model.bounds, size);
    const center = {
      x: projected.x + pointer.x * point.depth * 6,
      y: projected.y + pointer.y * point.depth * 6,
    };
    const diameter = (5 + point.depth) * Math.sqrt(Math.min(camera.zoom, 4));
    const node: TopicMapNode = {
      point,
      matchesFilters:
        (!readingTopic || point.groupId === readingTopic) &&
        (!matchingTraceIds || matchingTraceIds.has(point.traceId)),
      center,
      worldPosition,
      rect: {
        x: center.x - diameter / 2,
        y: center.y - diameter / 2,
        width: diameter,
        height: diameter,
      },
    };
    nodeById.set(point.traceId, node);
    if (
      node.rect.x <= size.width &&
      node.rect.x + diameter >= 0 &&
      node.rect.y <= size.height &&
      node.rect.y + diameter >= 0
    )
      nodes.push(node);
  }
  return {
    model,
    camera,
    size,
    pointer,
    readingTopic,
    matchingTraceIds,
    zones: model.zones,
    nodes,
    nodeById,
  };
}

type MapTextLabel = {
  id: string;
  kind: "zone";
  title: string;
  color: string;
  description: string;
  rect: MapRectangle;
  fontSize: number;
  /** Collision visibility; follows the camera and must not lag behind it. */
  opacity: number;
  /** Selection and filter dimming, independent of placement. */
  emphasis: number;
  detailOpacity: number;
  /** The topic the user selected; its name is always shown at full strength. */
  selected: boolean;
  /** The topic's matching traces while filters are on; such names are always shown. */
  matchCount: number | null;
};

/** Pixels of clear space over which a crowded label fades back in. */
const labelFadeGap = 16;

/** Upper-bound bold title width in ems, so short names are not clipped by their box. */
function titleEms(title: string) {
  let ems = 0.5;
  for (const char of title) {
    const code = char.codePointAt(0) ?? 0;
    if (code >= 0x2e80 || char === "M" || char === "W") ems += 1;
    else if (char !== char.toLowerCase()) ems += 0.75;
    else ems += 0.62;
  }
  return ems;
}

/** Largest axis gap between two rectangles; negative only when they intersect. */
function rectangleGap(a: MapRectangle, b: MapRectangle) {
  return Math.max(
    a.x - (b.x + b.width),
    b.x - (a.x + a.width),
    a.y - (b.y + b.height),
    b.y - (a.y + a.height),
  );
}

/** Fewer map dots than this make a share too noisy to rank by, e.g. 1 of 1. */
const MIN_RANKED_MAPPED = 3;

export type TopicMatch = { matched: number; mapped: number };

/**
 * Highest matching share first, then most matches; topics with too few map
 * dots follow by matches.
 */
export function compareTopicMatches(
  a: TopicMatch | undefined,
  b: TopicMatch | undefined,
) {
  const share = (match: TopicMatch | undefined) =>
    match && match.mapped >= MIN_RANKED_MAPPED
      ? match.matched / match.mapped
      : -1;
  return share(b) - share(a) || (b?.matched ?? 0) - (a?.matched ?? 0);
}

/** Lower ranks claim label space first: the selected topic, then matching topics, then the rest by size. */
function labelRank(label: MapTextLabel) {
  if (label.selected) return 0;
  return label.matchCount ? 1 : 2;
}

/**
 * `pickedTopic` is a topic chosen outside the map, such as from the topic list.
 * `matchCounts` holds each topic's traces that meet the page's filters, apart from the pick.
 */
export function prepareMapTextLabels(
  frame: TopicMapNodeFrame,
  pickedTopic: string | null = null,
  matchCounts?: ReadonlyMap<string, number>,
): MapTextLabel[] {
  const { camera, model, size, readingTopic, matchingTraceIds } = frame;
  const detailOpacity = smoothStep(3.5, 7, camera.zoom);
  const labels: { label: MapTextLabel; mapped: number }[] = [];
  const fontSize =
    13 +
    smoothStep(1, 2.5, camera.zoom) * 2 +
    smoothStep(3, 8, camera.zoom) * 3;
  const visible = (rect: MapRectangle) =>
    rect.x + rect.width > 0 &&
    rect.y + rect.height > 0 &&
    rect.x < size.width &&
    rect.y < size.height;
  for (const zone of frame.zones) {
    // Unassigned and awaiting traces are not a topic, so they get no name on the map.
    if (!isTopicZone(zone.id)) continue;
    const selected = zone.id === readingTopic || zone.id === pickedTopic;
    const matchCount = matchCounts ? (matchCounts.get(zone.id) ?? 0) : null;
    // Zoomed out, only distinct topics are named; overlapping ones fade in with zoom unless they hold matches.
    const reveal =
      zone.overlapsLarger && !selected && !matchCount
        ? smoothStep(2, 3.5, camera.zoom)
        : 1;
    if (reveal === 0) continue;
    const titleWidth = titleEms(zone.name) * fontSize;
    const width = Math.min(
      // Short names hug their text until the description needs room.
      Math.max(64 + 136 * detailOpacity, titleWidth),
      260,
      Math.max(80, size.width - 32),
    );
    const titleHeight =
      Math.min(2, Math.ceil(titleWidth / width)) * fontSize * 1.2;
    const height = titleHeight + (matchCount ? 16 : 0) + 40 * detailOpacity;
    const topLeft = screenPoint(
      { x: zone.bounds.minX, y: zone.bounds.maxY },
      camera,
      model.bounds,
      size,
    );
    const bottomRight = screenPoint(
      { x: zone.bounds.maxX, y: zone.bounds.minY },
      camera,
      model.bounds,
      size,
    );
    const left = Math.max(0, topLeft.x);
    const right = Math.min(size.width, bottomRight.x);
    const top = Math.max(0, topLeft.y);
    const bottom = Math.min(size.height, bottomRight.y);
    // A zone keeps one geographic label as its center moves beyond the viewport.
    // Clamping to the visible intersection is continuous through pan and zoom.
    // Names fade in over the last pixels as a topic's bounds cross the viewport
    // edge, so a clamped label never claims its space in a single frame.
    const entering = smoothStep(
      0,
      24,
      Math.min(
        bottomRight.x,
        size.width - topLeft.x,
        bottomRight.y,
        size.height - topLeft.y,
      ),
    );
    if (right < left || bottom < top || entering === 0) continue;
    const center = screenPoint(zone.anchor, camera, model.bounds, size);
    const xInset = Math.min(width / 2 + 12, (right - left) / 2);
    const yInset = Math.min(height / 2 + 12, (bottom - top) / 2);
    const x = Math.max(left + xInset, Math.min(right - xInset, center.x));
    const y = Math.max(top + yInset, Math.min(bottom - yInset, center.y));
    const topInset = Math.min(44, size.height / 4);
    const bottomInset = Math.min(28, size.height / 4);
    const rect = {
      x: Math.min(
        Math.max(8, x - width / 2),
        Math.max(8, size.width - width - 8),
      ),
      y: Math.min(
        Math.max(topInset, y - height / 2),
        Math.max(topInset, size.height - height - bottomInset),
      ),
      width,
      height,
    };
    if (!visible(rect)) continue;
    const matchesFilters =
      Boolean(matchCount) ||
      !matchingTraceIds ||
      zone.points.some((point) => matchingTraceIds.has(point.traceId));
    labels.push({
      label: {
        id: zone.id,
        kind: "zone",
        title: zone.name,
        color: zone.color,
        description: zone.description,
        rect,
        fontSize,
        // Placement starts from the overlap and edge gates, so a hidden name claims no space.
        opacity: reveal * entering,
        emphasis: selected
          ? 1
          : (readingTopic ? 0.4 : 1) * (matchesFilters ? 1 : 0.15),
        detailOpacity,
        selected,
        matchCount,
      },
      mapped: zone.points.length,
    });
  }

  return placeLabels(labels);
}

/**
 * Greedy placement in rank order. A label's placement drops as its clear space
 * to earlier labels shrinks, weighted by how strongly each earlier label claims
 * its spot. A label claims fully before it becomes visible, so visible labels
 * never overlap, and every step is continuous in the camera, so names fade
 * rather than pop while zooming or panning. Filters rank names with matches
 * first by match share (then count), so a filtered map names the strongest
 * matching topics.
 */
function placeLabels(
  candidates: { label: MapTextLabel; mapped: number }[],
): MapTextLabel[] {
  const placed: { rect: MapRectangle; claim: number }[] = [];
  const opacityById = new Map<string, number>();
  const byRank = candidates
    .map(({ label, mapped }, order) => ({
      label,
      mapped,
      order,
      rank: labelRank(label),
    }))
    .sort((a, b) => {
      const rankDiff = a.rank - b.rank;
      if (rankDiff !== 0) return rankDiff;
      if (a.rank === 1) {
        const matchDiff = compareTopicMatches(
          { matched: a.label.matchCount ?? 0, mapped: a.mapped },
          { matched: b.label.matchCount ?? 0, mapped: b.mapped },
        );
        if (matchDiff !== 0) return matchDiff;
      }
      return a.order - b.order;
    });
  for (const { label } of byRank) {
    let placement = label.opacity;
    for (const other of placed)
      placement = Math.min(
        placement,
        1 -
          other.claim *
            (1 -
              smoothStep(
                0,
                labelFadeGap,
                rectangleGap(label.rect, other.rect),
              )),
      );
    opacityById.set(label.id, smoothStep(0.5, 1, placement));
    const claim = smoothStep(0, 0.5, placement);
    if (claim > 0) placed.push({ rect: label.rect, claim });
  }
  return candidates.map(({ label }) => ({
    ...label,
    opacity: opacityById.get(label.id) ?? 0,
  }));
}

export function hitMapNode(
  frame: TopicMapNodeFrame,
  at: MapPosition,
): MapPoint | null {
  let nearest: TopicMapNode | null = null;
  let distance = Infinity;
  let inside = false;
  for (const node of frame.nodes) {
    const proximity = Math.hypot(node.center.x - at.x, node.center.y - at.y);
    const contains = proximity <= node.rect.width / 2;
    if (!contains && (inside || proximity > 12)) continue;
    if (
      (contains && !inside) ||
      proximity < distance ||
      (proximity === distance &&
        node.point.traceId < (nearest?.point.traceId ?? ""))
    ) {
      nearest = node;
      distance = proximity;
      inside = contains;
    }
  }
  return nearest?.point ?? null;
}

/** Topic halos fade out as you zoom in, so close clusters keep a clean background. */
export function haloVisibility(zoom: number) {
  return 1 - smoothStep(3, 10, zoom);
}
export function zoneHalo(
  zone: TopicMapModel["zones"][number],
  camera: Camera,
  bounds: Bounds,
  size: Size,
) {
  const center = screenPoint(zone, camera, bounds, size);
  const scale = baseScale(bounds, size) * camera.zoom;
  return {
    ...center,
    rx: Math.max(28, (zone.bounds.maxX - zone.bounds.minX) * scale * 0.62),
    ry: Math.max(28, (zone.bounds.maxY - zone.bounds.minY) * scale * 0.62),
  };
}

type MapHoverRectangle = MapRectangle & {
  anchorY: number;
  anchorFraction: 0 | 0.5 | 1;
};

function hoverRectangle(
  anchor: MapRectangle,
  size: Size,
  desired: Size,
): MapHoverRectangle | null {
  if (size.width <= 0 || size.height <= 0) return null;
  const margin = Math.min(12, size.width / 4, size.height / 4);
  const width = Math.min(desired.width, size.width - margin * 2);
  const height = Math.min(desired.height, size.height - margin * 2);
  const center = {
    x: anchor.x + anchor.width / 2,
    y: anchor.y + anchor.height / 2,
  };
  const clampCard = (
    left: number,
    top: number,
    w = width,
    h = height,
  ): MapHoverRectangle => {
    const x = Math.min(Math.max(margin, left), size.width - w - margin);
    const y = Math.min(Math.max(margin, top), size.height - h - margin);
    let anchorY = center.y;
    let anchorFraction: MapHoverRectangle["anchorFraction"] = 0.5;
    if (y + h <= anchor.y - 4) {
      anchorY = y + h;
      anchorFraction = 1;
    } else if (y >= anchor.y + anchor.height + 4) {
      anchorY = y;
      anchorFraction = 0;
    }
    return {
      x,
      y,
      width: w,
      height: h,
      anchorY,
      anchorFraction,
    };
  };
  const candidates = [
    [anchor.x + anchor.width + 12, center.y - height / 2],
    [anchor.x - width - 12, center.y - height / 2],
    [center.x - width / 2, anchor.y + anchor.height + 12],
    [center.x - width / 2, anchor.y - height - 12],
  ];
  for (const [x, y] of candidates) {
    const card = clampCard(x, y);
    if (
      card.x >= anchor.x + anchor.width + 4 ||
      card.x + card.width <= anchor.x - 4 ||
      card.y >= anchor.y + anchor.height + 4 ||
      card.y + card.height <= anchor.y - 4
    )
      return card;
  }
  const regions = [
    {
      x: anchor.x + anchor.width + 12,
      y: center.y - height / 2,
      width: size.width - margin - anchor.x - anchor.width - 12,
      height: size.height - margin * 2,
    },
    {
      x: margin,
      y: center.y - height / 2,
      width: anchor.x - margin - 12,
      height: size.height - margin * 2,
    },
    {
      x: margin,
      y: anchor.y + anchor.height + 12,
      width: size.width - margin * 2,
      height: size.height - margin - anchor.y - anchor.height - 12,
    },
    {
      x: margin,
      y: anchor.y - height - 12,
      width: size.width - margin * 2,
      height: anchor.y - margin - 12,
    },
  ]
    .filter((region) => region.width > 0 && region.height > 0)
    .map((region) => ({
      ...region,
      width: Math.min(width, region.width),
      height: Math.min(height, region.height),
    }))
    .sort((a, b) => b.width * b.height - a.width * a.height);
  const region = regions[0];
  if (region) return clampCard(region.x, region.y, region.width, region.height);
  return clampCard(center.x - width / 2, center.y - height / 2);
}

type TraceHover = {
  point: MapPoint;
  topicName: string | undefined;
  node: TopicMapNode;
  position: MapPosition;
  card: MapHoverRectangle;
  excerpt: string;
};
type ZoneHover = MapZone & {
  position: MapPosition;
  label: MapHoverRectangle;
  detail: string;
};
export function prepareMapHover(
  frame: TopicMapNodeFrame,
  hoveredId: string | null,
  hoveredZoneId: string | null,
): { traces: TraceHover[]; zones: ZoneHover[] } {
  const node = hoveredId ? frame.nodeById.get(hoveredId) : undefined;
  if (node) {
    if (!frame.nodes.includes(node)) return { traces: [], zones: [] };
    const card = hoverRectangle(node.rect, frame.size, {
      width: 264,
      height: 184,
    });
    return {
      traces: card
        ? [
            {
              point: node.point,
              topicName: frame.model.zones.find(
                (zone) => zone.id === node.point.groupId,
              )?.name,
              node,
              position: node.center,
              card,
              excerpt: node.point.summary,
            },
          ]
        : [],
      zones: [],
    };
  }
  const zone = frame.zones.find((item) => item.id === hoveredZoneId);
  if (!zone) return { traces: [], zones: [] };
  const position = screenPoint(
    zone,
    frame.camera,
    frame.model.bounds,
    frame.size,
  );
  const label = hoverRectangle(
    { ...position, width: 0, height: 0 },
    frame.size,
    { width: 264, height: 108 },
  );
  return {
    traces: [],
    zones: label
      ? [{ ...zone, position, label, detail: zone.description }]
      : [],
  };
}
