/* oxlint-disable no-lonely-if -- baseline before rule enablement */
/* eslint-disable @typescript-eslint/no-use-before-define */
import { JsonNested } from "./zod";
import { isSafeNumber } from "lossless-json";

// Dangerous keys that could lead to prototype pollution
const DANGEROUS_KEYS = new Set(["__proto__", "constructor", "prototype"]);

// attempts to parse Python dict/list string to JSON object
// LangChain/LangGraph v1 tool calls are logged as python dicts for example
function tryParsePythonDict(str: string): unknown {
  // performance: early terminate unless has single quotes AND dict/list structure chars
  if (!str.includes("'") || !(str.includes("{") || str.includes("["))) {
    return str;
  }

  if (str.length > 1_000_000) {
    return str;
  }

  const trimmed = str.trim();
  if (trimmed[0] !== "{" && trimmed[0] !== "[") {
    return str;
  }

  try {
    // Convert Python syntax to JSON:
    // 1. Replace Python boolean/null literals (with word boundaries)
    // 2. Replace single quotes with double quotes
    const jsonStr = trimmed
      .replace(/\bTrue\b/g, "true")
      .replace(/\bFalse\b/g, "false")
      .replace(/\bNone\b/g, "null")
      // NOTE: this converts all ' indiscriminately and might break some JSONs with escaped '
      // not that bad, because we only call this function, after JSON.parse has already failed
      // therefore, the failure case is the default already.
      .replace(/'/g, '"');

    // parsePreservingPrecision (not JSON.parse) so big integers in Python-dict
    // payloads (e.g. LangChain/LangGraph run IDs) keep their precision too.
    return parsePreservingPrecision(jsonStr);
  } catch {
    return str;
  }
}

/**
 * Options for deepParseJson
 */
export interface DeepParseJsonOptions {
  /** Approximate object size in characters to traverse (default: 500,000).
   * Larger nested strings stay raw and count only as opaque leaves.
   * Root string inputs retain their existing parsing behavior.
   */
  maxSize?: number;
  /** Maximum recursion depth (default: 3) */
  maxDepth?: number;
}

/** Bound object traversal without serializing oversized, opaque string fields. */
function exceedsParseSize(json: object, maxSize: number): boolean {
  type Frame = {
    value: object;
    keys: string[] | null;
    length: number;
    index: number;
  };
  const stack: Frame[] = [];
  const ancestors = new Set<object>();
  let value: unknown = json;
  let size = 0;

  while (true) {
    if (typeof value === "string") {
      // Count an opaque leaf as null, without scanning or copying its contents.
      size += value.length > maxSize ? 4 : value.length + 2;
    } else if (typeof value === "object" && value !== null) {
      if (ancestors.has(value)) return true;
      const keys = Array.isArray(value) ? null : Object.keys(value);
      const length = Array.isArray(value) ? value.length : keys!.length;
      size += 2 + Math.max(0, length - 1); // Brackets/braces and commas.
      // Every child costs at least one character. Reject wide containers before
      // reading their children or allocating parser entries for them.
      if (size + length > maxSize) return true;
      ancestors.add(value);
      stack.push({ value, keys, length, index: 0 });
    } else {
      size += String(value).length;
    }
    if (size > maxSize) return true;

    while (stack.length > 0) {
      const frame = stack[stack.length - 1];
      if (frame.index < frame.length) break;
      ancestors.delete(frame.value);
      stack.pop();
    }
    if (stack.length === 0) return false;

    const frame = stack[stack.length - 1];
    const index = frame.index++;
    if (frame.keys) {
      const key = frame.keys[index];
      size += key.length + 3; // Key quotes and colon.
      if (size > maxSize) return true;
      value = (frame.value as Record<string, unknown>)[key];
    } else {
      value = (frame.value as unknown[])[index];
    }
  }
}

/**
 * Deeply parses a JSON string or object for nested stringified JSON
 * Performance optimized with size and depth limits to prevent UI freezing
 *
 * @param json JSON string or object to parse
 * @param options Options to control parsing behavior
 * @returns Parsed JSON object
 */
export function deepParseJson(
  json: unknown,
  options: DeepParseJsonOptions = {},
): unknown {
  const { maxSize = 500_000, maxDepth = 3 } = options;

  // Root strings are also used for document decoding on the server. Only
  // object inputs use the traversal limit and opaque-string handling.
  let maxStringSize = Infinity;
  if (typeof json === "object" && json !== null) {
    if (exceedsParseSize(json, maxSize)) return json;
    maxStringSize = maxSize;
  }

  // Perform depth-limited parsing
  const result = deepParseJsonRecursive(json, 0, maxDepth, maxStringSize);

  return result;
}

/**
 * Internal recursive implementation with depth tracking
 */
function deepParseJsonRecursive(
  json: unknown,
  currentDepth: number,
  maxDepth: number,
  maxStringSize: number,
): unknown {
  // Stop recursing if we've hit max depth
  if (currentDepth >= maxDepth) {
    return json;
  }

  if (typeof json === "string") {
    if (json.length > maxStringSize) return json;
    // A bare JSON number literal stays a string: this preserves user-provided
    // numeric strings and, critically, big integers that would lose precision
    // if coerced to a JS number (issue #6628).
    if (isJsonNumberLiteral(json)) return json;
    try {
      const parsed = parsePreservingPrecision(json);
      return deepParseJsonRecursive(
        parsed,
        currentDepth + 1,
        maxDepth,
        maxStringSize,
      );
    } catch {
      const pythonParsed = tryParsePythonDict(json);
      if (pythonParsed !== json) {
        return deepParseJsonRecursive(
          pythonParsed,
          currentDepth + 1,
          maxDepth,
          maxStringSize,
        );
      }
      return json; // If it's not a valid JSON string, just return the original string
    }
  } else if (typeof json === "object" && json !== null) {
    // Handle arrays
    if (Array.isArray(json)) {
      for (let i = 0; i < json.length; i++) {
        json[i] = deepParseJsonRecursive(
          json[i],
          currentDepth + 1,
          maxDepth,
          maxStringSize,
        );
      }
    } else {
      // Handle nested objects
      for (const key in json) {
        // Ensure we only iterate over the object's own properties
        if (Object.hasOwn(json, key)) {
          // Filter out dangerous keys to prevent prototype pollution
          if (DANGEROUS_KEYS.has(key)) {
            delete (json as Record<string, unknown>)[key];
          } else {
            (json as Record<string, unknown>)[key] = deepParseJsonRecursive(
              (json as Record<string, unknown>)[key],
              currentDepth + 1,
              maxDepth,
              maxStringSize,
            );
          }
        }
      }
    }
    return json;
  }

  return json;
}

/**
 * Stack entry for immutable iterative parsing
 * Each entry carries its processed result, enabling bottom-up reconstruction
 */
interface ParseStackEntry {
  input: unknown; // Original input value
  output?: unknown; // Processed output value (set after processing)
  parent: ParseStackEntry | null; // Parent entry (not the data structure)
  key: string | number | null;
  depth: number;
  childrenToProcess: number; // Count of children that need processing
  childrenResults?: ParseStackEntry[]; // Collected children for objects/arrays
  parsedEntry?: ParseStackEntry; // For strings that get parsed
}

/**
 * High-performance iterative implementation of deepParseJson
 * Uses immutable stack entries to avoid mutation bugs while maintaining speed
 *
 * Key optimizations:
 * - No cloning of input (immutable approach)
 * - Bottom-up reconstruction only where needed
 * - Minimal object allocations
 * - Direct semantic equivalence to recursive version
 *
 * @param json JSON string or object to parse
 * @param options Options to control parsing behavior
 * @returns Parsed JSON object
 */
export function deepParseJsonIterative(
  json: unknown,
  options: DeepParseJsonOptions = {},
): unknown {
  const { maxSize = 500_000, maxDepth = 3 } = options;

  let maxStringSize = Infinity;
  if (typeof json === "object" && json !== null) {
    if (exceedsParseSize(json, maxSize)) return json;
    maxStringSize = maxSize;
  }

  // Root entry
  const rootEntry: ParseStackEntry = {
    input: json,
    parent: null,
    key: null,
    depth: 0,
    childrenToProcess: 0,
  };

  const stack: ParseStackEntry[] = [rootEntry];
  const processed = new Set<ParseStackEntry>(); // Track which entries we've processed

  while (stack.length > 0) {
    const entry = stack[stack.length - 1]; // Peek, don't pop yet

    // If we've already processed this entry's children, finalize it
    if (processed.has(entry)) {
      stack.pop();
      continue;
    }

    const { input, depth } = entry;

    // Stop processing if we've hit max depth
    if (depth >= maxDepth) {
      entry.output = input;
      processed.add(entry);
      continue;
    }

    // Process strings - try to parse as JSON
    if (typeof input === "string") {
      if (input.length > maxStringSize) {
        entry.output = input;
        processed.add(entry);
        continue;
      }
      // A bare JSON number literal stays a string (see deepParseJsonRecursive):
      // preserves numeric strings and big integers that would otherwise lose
      // precision when coerced to a JS number (issue #6628).
      if (isJsonNumberLiteral(input)) {
        entry.output = input;
        processed.add(entry);
        continue;
      }

      let parsed: unknown;
      let wasParsed = false;

      try {
        parsed = parsePreservingPrecision(input);
        wasParsed = true;
      } catch {
        // Try Python dict parsing
        const pythonParsed = tryParsePythonDict(input);
        if (pythonParsed !== input) {
          parsed = pythonParsed;
          wasParsed = true;
        }
      }

      if (wasParsed && parsed !== undefined) {
        // The parsed value is conceptually at depth + 1
        // Check if that would exceed the limit
        if (depth + 1 > maxDepth) {
          // Parsed value would be too deep, keep as string
          entry.output = input;
          processed.add(entry);
          continue;
        }

        // Check if we've already created the parsed entry
        if (!(entry as any).parsedEntry) {
          // Create a new entry for the parsed value at depth + 1
          // This matches the recursive version's behavior: parse string, recurse at depth + 1
          const parsedEntry: ParseStackEntry = {
            input: parsed,
            parent: entry,
            key: null, // Not a child of a collection
            depth: depth + 1,
            childrenToProcess: 0,
          };

          (entry as any).parsedEntry = parsedEntry;
          stack.push(parsedEntry);
          continue;
        } else {
          // Parsed entry has been processed, use its output
          const parsedEntry = (entry as any).parsedEntry as ParseStackEntry;
          if (processed.has(parsedEntry)) {
            entry.output = parsedEntry.output;
            processed.add(entry);
            continue;
          } else {
            // Not ready yet
            continue;
          }
        }
      } else {
        // Not valid JSON (and the Python-dict fallback also failed), keep as-is.
        // Bare numeric literals never reach here — isJsonNumberLiteral above
        // already short-circuits them to preserve big-int precision (#6628).
        entry.output = input;
        processed.add(entry);
        continue;
      }
    }

    // Handle objects and arrays
    if (typeof input === "object" && input !== null) {
      const isArray = Array.isArray(input);
      const keys = isArray ? null : Object.keys(input);
      const length = isArray ? (input as unknown[]).length : keys!.length;

      // If no children, use input as-is
      if (length === 0) {
        entry.output = input;
        processed.add(entry);
        continue;
      }

      // Use a property to store children results
      if (!entry.childrenResults) {
        (entry as any).childrenResults = [];
      }
      const childrenResults = (entry as any)
        .childrenResults as ParseStackEntry[];

      // If we haven't added children yet, add them now
      if (childrenResults.length === 0) {
        // Add children to stack in reverse order (so they process in correct order)
        if (isArray) {
          const arr = input as unknown[];
          for (let i = arr.length - 1; i >= 0; i--) {
            const childEntry = {
              input: arr[i],
              parent: entry,
              key: i,
              depth: depth + 1,
              childrenToProcess: 0,
            };
            childrenResults.push(childEntry);
            stack.push(childEntry);
          }
        } else {
          const obj = input as Record<string, unknown>;
          for (let i = keys!.length - 1; i >= 0; i--) {
            const key = keys![i];
            if (Object.hasOwn(obj, key)) {
              const childEntry = {
                input: obj[key],
                parent: entry,
                key: key,
                depth: depth + 1,
                childrenToProcess: 0,
              };
              childrenResults.push(childEntry);
              stack.push(childEntry);
            }
          }
        }
        // Reverse to maintain order
        childrenResults.reverse();
        continue;
      }

      // Check if all children are processed
      const allChildrenProcessed = childrenResults.every((child) =>
        processed.has(child),
      );
      if (!allChildrenProcessed) {
        // Not ready yet, will come back
        continue;
      }

      // All children processed, reconstruct this level
      // Check if any children changed
      const anyChildChanged = childrenResults.some(
        (child) => child.output !== child.input,
      );

      // Check if input object has dangerous keys that need filtering
      const hasDangerousKeys =
        !isArray &&
        Object.keys(input as object).some((key) => DANGEROUS_KEYS.has(key));

      if (!anyChildChanged && !hasDangerousKeys) {
        // No children changed and no dangerous keys, reuse input
        entry.output = input;
      } else {
        // Reconstruct with new children
        if (isArray) {
          entry.output = childrenResults.map((child) => child.output);
        } else {
          const newObj: Record<string, unknown> = {};
          for (const child of childrenResults) {
            const key = child.key as string;
            // Filter out dangerous keys to prevent prototype pollution
            if (!DANGEROUS_KEYS.has(key)) {
              newObj[key] = child.output;
            }
          }
          entry.output = newObj;
        }
      }

      processed.add(entry);
      continue;
    }

    // Primitive value (number, boolean, null)
    entry.output = input;
    processed.add(entry);
  }

  return rootEntry.output;
}

/**
 * Pattern to detect JSON numbers that might lose precision with native JSON.parse.
 *
 * Catches:
 * 1. [\d.]{13,} - 13+ characters of digits/dots (conservative threshold for ~12+ significant digits)
 * 2. \d[eE] - scientific notation (always take the precision-preserving path for safety)
 */
const UNSAFE_NUMBER_PATTERN = /[\d.]{13,}|\d[eE]/;
const JSON_NUMBER_LITERAL_PATTERN =
  /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/;

export const isJsonNumberLiteral = (value: string): boolean =>
  JSON_NUMBER_LITERAL_PATTERN.test(value.trim());

/**
 * JSON.parse reviver with source-text access (TC39 json-parse-with-source,
 * V8 in Node >= 21 and evergreen browsers). The `context` parameter is not
 * yet part of the es2023 lib types, hence the local signature. `context` is
 * optional so the function stays assignable to the classic reviver type.
 */
type ReviverWithSource = (
  this: unknown,
  key: string,
  value: unknown,
  context?: { source?: string },
) => unknown;

/**
 * Keeps numbers that cannot round-trip through a JS double as their exact
 * source token (a string) instead of the rounded double. `context.source` is
 * only provided for primitive values, so objects/arrays pass through.
 */
const preserveUnsafeNumbers: ReviverWithSource = (_key, value, context) =>
  typeof value === "number" &&
  context?.source !== undefined &&
  !isSafeNumber(context.source)
    ? context.source
    : value;

/**
 * Parses a JSON string like JSON.parse, but preserves integers beyond
 * Number.MAX_SAFE_INTEGER (2^53-1) by emitting them as strings instead of
 * rounding them to a JS double (issue #6628). Throws on invalid JSON, exactly
 * like JSON.parse, so callers can fall back to other parsing strategies.
 */
const parsePreservingPrecision = (json: string): unknown => {
  // Fast path: native JSON.parse when no number could lose precision.
  if (!UNSAFE_NUMBER_PATTERN.test(json)) {
    return JSON.parse(json);
  }

  // Precision path: native JSON.parse with a source-access reviver. Safe
  // numbers stay real numbers, unsafe ones keep their exact source token as
  // a string. Native parsing here replaced lossless-json's pure-JS parser,
  // which dominated heap allocation on large payloads (any 13+ digit run or
  // digit-followed-by-e — e.g. ms timestamps or base64 — lands on this path).
  // On runtimes without source access (Safari < 18.4, Firefox < 135) the
  // reviver receives no context and unsafe numbers round like plain
  // JSON.parse; the server (Node >= 21) always preserves them.
  return JSON.parse(json, preserveUnsafeNumbers);
};

export const parseJsonPrioritised = (
  json: string,
): JsonNested | string | undefined => {
  try {
    return parsePreservingPrecision(json) as JsonNested;
  } catch {
    return json;
  }
};

/**
 * Parses a value that may be a JSON string. Non-strings and unparsable
 * strings pass through unchanged; parsing preserves big-integer precision
 * (parseJsonPrioritised).
 */
export const parseJsonIfString = (value: unknown): unknown =>
  typeof value === "string" ? parseJsonPrioritised(value) : value;

export function safeJsonParse(value: string): unknown {
  try {
    return JSON.parse(value);
  } catch {
    return undefined;
  }
}

export function stableJsonStringify(value: unknown): string {
  return JSON.stringify(sortJsonValue(value)) ?? "undefined";
}

function compareJsonKeys(left: string, right: string): number {
  if (left < right) return -1;
  return left > right ? 1 : 0;
}

function sortJsonValue(value: unknown, key = ""): unknown {
  const normalized =
    value &&
    typeof value === "object" &&
    typeof (value as { toJSON?: unknown }).toJSON === "function"
      ? (value as { toJSON: (k: string) => unknown }).toJSON(key)
      : value;

  if (Array.isArray(normalized)) {
    return normalized.map((item, index) => sortJsonValue(item, String(index)));
  }

  if (normalized && typeof normalized === "object") {
    return Object.fromEntries(
      Object.entries(normalized)
        .filter(([, nestedValue]) => typeof nestedValue !== "function")
        .sort(([left], [right]) => compareJsonKeys(left, right))
        .map(([nestedKey, nestedValue]) => [
          nestedKey,
          sortJsonValue(nestedValue, nestedKey),
        ]),
    );
  }

  return normalized;
}
