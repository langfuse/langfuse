export type GuardrailTestSegment = {
  text: string;
  matched: boolean;
};

/** Converts UTF-16 match spans into contiguous highlight segments. */
export function segmentsFromMatchSpans(
  text: string,
  matches: readonly { start: number; end: number }[],
): GuardrailTestSegment[] {
  if (!text) return [];
  const spans: Array<[number, number]> = [];
  for (const match of matches) {
    const start = Math.max(0, Math.min(text.length, match.start));
    const end = Math.max(0, Math.min(text.length, match.end));
    if (start < end) spans.push([start, end]);
  }
  if (spans.length === 0) return [{ text, matched: false }];

  spans.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const merged: Array<[number, number]> = [];
  for (const [start, end] of spans) {
    const previous = merged.at(-1);
    if (previous && start <= previous[1]) {
      previous[1] = Math.max(previous[1], end);
    } else {
      merged.push([start, end]);
    }
  }

  const segments: GuardrailTestSegment[] = [];
  let cursor = 0;
  for (const [start, end] of merged) {
    if (start > cursor) {
      segments.push({ text: text.slice(cursor, start), matched: false });
    }
    segments.push({ text: text.slice(start, end), matched: true });
    cursor = end;
  }
  if (cursor < text.length) {
    segments.push({ text: text.slice(cursor), matched: false });
  }
  return segments;
}
