// Leave headroom below V8's 134,217,726 UTF-16 code unit threshold for
// a single string (https://github.com/nodejs/node/issues/66489).
const FAST_STRINGIFY_LIMIT = 128_000_000;

/**
 * Inspect plain JSON after normalization. String.length is the UTF-16 length
 * V8 uses, so even a large attachment takes constant time to measure.
 * Fall back to safe serialization for deep trees or large numeric arrays.
 */
export function maxJsonStringLength(body: object): number | undefined {
  let remaining = 10_000;
  let longest = 0;

  function visit(value: unknown, depth: number): boolean {
    if (--remaining < 0 || depth > 64) return false;
    if (typeof value === "string") {
      longest = Math.max(longest, value.length);
      return true;
    }
    if (value === null || typeof value !== "object") return true;
    if ("toJSON" in value && typeof value.toJSON === "function") return false;
    if (Array.isArray(value)) {
      if (value.length > remaining) return false;
      for (const item of value) {
        if (!visit(item, depth + 1)) return false;
      }
      return true;
    }
    const prototype = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) return false;
    for (const key in value) {
      if (!Object.hasOwn(value, key)) continue;
      longest = Math.max(longest, key.length);
      if (!visit((value as Record<string, unknown>)[key], depth + 1))
        return false;
    }
    return true;
  }

  return visit(body, 0) ? longest : undefined;
}

export function stringifyWithSizeHint(
  body: object,
  maxStringLength?: number,
): string {
  if (
    maxStringLength !== undefined &&
    maxStringLength > 0 &&
    maxStringLength < FAST_STRINGIFY_LIMIT
  ) {
    return JSON.stringify(body);
  }

  // An explicit null replacer bypasses the Node 26 fast path that can
  // abort the process when reserving space for a large string.
  return JSON.stringify(body, null);
}
