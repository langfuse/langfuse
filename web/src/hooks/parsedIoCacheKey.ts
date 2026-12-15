/**
 * Cheap, stable React Query cache signatures for parsed-I/O hooks
 * (`useParsedTrace`, `useParsedObservation`) — LFE-10992, part of the
 * LFE-10152 large-traces epic.
 *
 * Both hooks previously embedded the raw `input`/`output`/`metadata` values
 * directly in the queryKey, which forces React Query's `hashKey` to
 * `JSON.stringify` the whole — potentially multi-MB — payload into the query
 * hash on EVERY render (`defaultQueryOptions` recomputes the hash on each
 * `useQuery` call, and its replacer even sorts object keys). That is an
 * O(payload) main-thread serialization done purely for cache bookkeeping —
 * precisely the kind of whole-payload stringify the large-traces work exists
 * to remove.
 *
 * The replacement keys by the (unique) trace/observation id plus a per-field
 * signature from `cheapHash`, which is content-sensitive (so a same-length
 * refetch such as `"pending"` → `"running"` still invalidates the parse) but
 * never `JSON.stringify`s the payload. Callers memoize the hash on the raw
 * reference, so the O(n) pass runs only when a field actually changes — the
 * exact moment a re-parse is wanted — and is O(1) amortized per render.
 */

const UINT32_MOD = 0x1_0000_0000;

function toUint32(value: number): number {
  if (!Number.isFinite(value)) return 0;
  if (value === 0) return 0;
  let n = value % UINT32_MOD;
  if (n < 0) n += UINT32_MOD;
  return n;
}

/**
 * Fast 32-bit string mixer for cache signatures. Not cryptographic; used only
 * to detect content changes. One O(n) pass with `Math.imul`, no allocation.
 */
function hashString(str: string, seed = 0): number {
  let h = toUint32(2166136261 + seed);
  for (let i = 0; i < str.length; i++) {
    h = toUint32(Math.imul(h, 16777619) + str.charCodeAt(i));
  }
  return h;
}

/**
 * Content hash of an object/array, from its serialization. Guarded: a circular
 * or otherwise unserializable value falls back to `x` (shape-only), which only
 * loses content-sensitivity for that rare payload — the unique id in the
 * queryKey still scopes it. This DOES serialize to hash, but callers memoize
 * `cheapHash` on the raw reference, so it runs only when the field actually
 * changes (a real change = when a re-parse is wanted), never per render.
 */
function contentHash(value: object): number | string {
  try {
    return hashString(JSON.stringify(value));
  } catch {
    return "x";
  }
}

/**
 * Content-sensitive cache signature for one parse-input field.
 *
 * Returns a compact descriptor that changes whenever the field's content
 * changes — never the payload itself: `s<len>:<hash>` for strings (length +
 * hash, so same-length-different-content still differs), `a<len>:<hash>` for
 * arrays and `o<keys>:<hash>` for objects (size + content hash, so a
 * same-shape value change such as `{"status":"pending"}` → `{"status":
 * "running"}` still differs — no cache collision), the literal for primitives,
 * `∅` for null/undefined. The type-tag prefix keeps namespaces distinct (a
 * 5-char string never collides with a 5-element array).
 *
 * The trace/observation I/O fields that flow through here are `string | null`
 * in practice, so the string branch is the operative one; the object/array
 * branches exist for defensive correctness and consistency.
 */
export function cheapHash(value: unknown): string {
  if (value === null || value === undefined) return "∅";
  if (typeof value === "string") return `s${value.length}:${hashString(value)}`;
  if (Array.isArray(value)) return `a${value.length}:${contentHash(value)}`;
  if (typeof value === "object")
    return `o${Object.keys(value).length}:${contentHash(value)}`;
  return `p${String(value)}`;
}
