export interface GradeResult {
  correct: boolean;
  /** Short human-readable reason when incorrect. */
  detail?: string;
}

const DEFAULT_RELATIVE_TOLERANCE = 0.01;
/** Below this magnitude numbers are compared absolutely, so 0 vs 1e-12 passes. */
const ABSOLUTE_FLOOR = 1e-9;

function numbersClose(
  expected: number,
  actual: number,
  rel = DEFAULT_RELATIVE_TOLERANCE,
): boolean {
  if (!Number.isFinite(expected) || !Number.isFinite(actual)) {
    return expected === actual;
  }
  const diff = Math.abs(expected - actual);
  if (diff <= ABSOLUTE_FLOOR) return true;
  return diff <= rel * Math.abs(expected);
}

function normalizeString(s: string): string {
  return s.trim().toLowerCase();
}

/**
 * Structural comparison: strings case/whitespace-insensitive, numbers within
 * the relative tolerance, arrays order-sensitive, objects by expected keys
 * (extra keys in `actual` are ignored).
 */
function looseEqual(
  expected: unknown,
  actual: unknown,
  rel = DEFAULT_RELATIVE_TOLERANCE,
): boolean {
  if (typeof expected === "number" && typeof actual === "number") {
    return numbersClose(expected, actual, rel);
  }
  if (typeof expected === "string" && typeof actual === "string") {
    return normalizeString(expected) === normalizeString(actual);
  }
  if (expected === null || actual === null) return expected === actual;
  if (Array.isArray(expected)) {
    return (
      Array.isArray(actual) &&
      expected.length === actual.length &&
      expected.every((e, i) => looseEqual(e, actual[i], rel))
    );
  }
  if (typeof expected === "object" && typeof actual === "object") {
    const a = actual as Record<string, unknown>;
    return Object.entries(expected as Record<string, unknown>).every(([k, v]) =>
      looseEqual(v, a[k], rel),
    );
  }
  return expected === actual;
}

export function exact<T>(expected: T, actual: T): GradeResult {
  return looseEqual(expected, actual, 0)
    ? { correct: true }
    : { correct: false, detail: mismatch(expected, actual) };
}

export function tolerant<T>(
  expected: T,
  actual: T,
  rel = DEFAULT_RELATIVE_TOLERANCE,
): GradeResult {
  return looseEqual(expected, actual, rel)
    ? { correct: true }
    : { correct: false, detail: mismatch(expected, actual) };
}

/**
 * Unordered row match: every expected row must match exactly one actual row
 * with the same key, values compared with `looseEqual`, and no extra rows.
 */
export function setMatch<Row>(
  expected: readonly Row[],
  actual: readonly Row[],
  key: (row: Row) => string,
  rel = DEFAULT_RELATIVE_TOLERANCE,
): GradeResult {
  const norm = (row: Row) => normalizeString(key(row));
  const actualByKey = new Map<string, Row>();
  for (const row of actual) {
    const k = norm(row);
    if (actualByKey.has(k)) {
      return { correct: false, detail: `duplicate row for key "${key(row)}"` };
    }
    actualByKey.set(k, row);
  }
  const missing: string[] = [];
  const wrong: string[] = [];
  for (const row of expected) {
    const got = actualByKey.get(norm(row));
    if (got === undefined) missing.push(key(row));
    else if (!looseEqual(row, got, rel)) wrong.push(key(row));
    actualByKey.delete(norm(row));
  }
  const extra = [...actualByKey.values()].map(key);
  if (missing.length === 0 && wrong.length === 0 && extra.length === 0) {
    return { correct: true };
  }
  const parts = [
    missing.length > 0 ? `missing: ${missing.join(", ")}` : "",
    wrong.length > 0 ? `wrong values: ${wrong.join(", ")}` : "",
    extra.length > 0 ? `unexpected: ${extra.join(", ")}` : "",
  ].filter(Boolean);
  return { correct: false, detail: parts.join("; ") };
}

function mismatch(expected: unknown, actual: unknown): string {
  const e = JSON.stringify(expected);
  const a = JSON.stringify(actual);
  const cut = (s: string) => (s.length > 300 ? s.slice(0, 300) + "…" : s);
  return `expected ${cut(e)}, got ${cut(a)}`;
}
