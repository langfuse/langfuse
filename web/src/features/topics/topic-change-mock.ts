// Mock data: every past count, change and badge here is a placeholder derived from topic ids,
// until real change data exists.

/** Changes smaller than this are not called out. */
const CHANGE_THRESHOLD = 0.2;
/** The default comparison: today against this many days ago. */
export const COMPARE_DAYS = 7;

type ChangeKind = "new" | "grew" | "shrank" | "gone" | "steady";

export type TopicChange = {
  kind: ChangeKind;
  now: number;
  before: number;
  /** Relative change; null when there is nothing to divide by. */
  ratio: number | null;
};

/** Exclusive-or of two whole numbers below 65536, one binary digit at a time. */
function xorLow(a: number, b: number) {
  let result = 0;
  for (let digit = 1; digit < 65536; digit *= 2) {
    if (Math.floor(a / digit) % 2 !== Math.floor(b / digit) % 2)
      result += digit;
  }
  return result;
}

/** FNV-1a over the text's UTF-16 units, folded to 0..1; stable per text. */
function hash01(text: string) {
  let hash = 2166136261;
  for (let index = 0; index < text.length; index++) {
    const low = hash % 65536;
    const product = Math.imul(
      hash - low + xorLow(low, text.charCodeAt(index)),
      16777619,
    );
    hash = product < 0 ? product + 4294967296 : product;
  }
  return (hash % 100_000) / 100_000;
}

/** Which way a group moves over the week; most hold steady. */
function groupDirection(groupId: string | undefined) {
  if (!groupId) return 0;
  const pick = hash01(`${groupId}:drift`);
  if (pick < 0.14) return 1;
  if (pick < 0.28) return -1;
  return 0;
}

/** Days ago a new topic first appeared; undefined for topics older than the history. */
function bornDaysAgo(topicId: string) {
  return hash01(`${topicId}:new`) < 0.035
    ? 1 + Math.floor(hash01(`${topicId}:born`) * 5)
    : undefined;
}

/** A topic's change over the week: a moving group is carried by a few of its topics. */
function weeklyChange(topicId: string, groupId: string | undefined) {
  const own = (hash01(`${topicId}:own`) - 0.5) * 0.2;
  const size = hash01(`${topicId}:size`);
  const carries = hash01(`${topicId}:carries`);
  const direction = groupDirection(groupId);
  if (direction > 0 && carries < 0.4) return 0.8 + size * 0.9;
  if (direction < 0 && carries < 0.65) return -(0.4 + size * 0.25);
  const spike = hash01(`${topicId}:spike`);
  if (spike < 0.02) return 0.5 + size * 0.5;
  if (spike > 0.98) return -(0.3 + size * 0.15);
  return own;
}

/** The topic's trace count `daysAgo` days back; today is its real count. */
export function topicCountAt(
  topic: { id: string; count: number },
  groupId: string | undefined,
  daysAgo: number,
) {
  if (daysAgo <= 0) return topic.count;
  const born = bornDaysAgo(topic.id);
  if (born !== undefined) {
    if (daysAgo >= born) return 0;
    return Math.max(1, Math.round(topic.count * (1 - daysAgo / born)));
  }
  // The weekly change compounds per day, with a little noise per day.
  const noise = (hash01(`${topic.id}:${daysAgo}`) - 0.5) * 0.06;
  const factor =
    (1 + weeklyChange(topic.id, groupId)) ** (-daysAgo / COMPARE_DAYS) *
    (1 + noise);
  return Math.max(1, Math.round(topic.count * factor));
}

function changeKind(ratio: number): ChangeKind {
  if (ratio >= CHANGE_THRESHOLD) return "grew";
  if (ratio <= -CHANGE_THRESHOLD) return "shrank";
  return "steady";
}

export function changeBetween(now: number, before: number): TopicChange {
  if (before === 0 && now === 0)
    return { kind: "steady", now, before, ratio: null };
  if (before === 0) return { kind: "new", now, before, ratio: null };
  if (now === 0) return { kind: "gone", now, before, ratio: -1 };
  const ratio = now / before - 1;
  return { kind: changeKind(ratio), now, before, ratio };
}

/** Traces on the day `daysAgo` back, for a timeline: today's total with a daily swing. */
export function dayVolume(total: number, daysAgo: number) {
  // The day is scrambled first; neighbouring days hash to neighbouring values otherwise.
  const swing = hash01(`day:${Math.sin(daysAgo * 12.9898) * 43758.5453}`);
  return Math.round(total * (0.6 + 0.8 * swing));
}

export type TopicBadge = "NEW" | "RESURFACED" | "SPIKING" | "DROPPING";

/**
 * At most one badge per topic, the first that applies:
 * NEW (not on the map at the start of the period), RESURFACED (new, but seen in an earlier run),
 * SPIKING (a jump in the last day), DROPPING (lost a fifth of its traces or more over the period).
 * Resurfaced and spiking are picked by hash; the mock history has no earlier runs or daily jumps to read.
 */
export function topicBadges(
  topics: readonly { id: string }[],
  changes: ReadonlyMap<string, TopicChange>,
) {
  const badges = new Map<string, TopicBadge>();
  for (const topic of topics) {
    const change = changes.get(topic.id);
    if (!change) continue;
    if (change.kind === "new")
      badges.set(
        topic.id,
        hash01(`${topic.id}:resurfaced`) < 0.35 ? "RESURFACED" : "NEW",
      );
    else if (change.kind === "grew" && hash01(`${topic.id}:spike`) < 0.3)
      badges.set(topic.id, "SPIKING");
    else if (change.kind === "shrank") badges.set(topic.id, "DROPPING");
  }
  return badges;
}
