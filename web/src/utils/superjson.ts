import Decimal from "decimal.js";
import { registerCustom, type SuperJSONResult } from "superjson";

// Superjson throws while walking an own key named `__proto__`, `constructor`,
// or `prototype`. Stored user JSON (dataset items, tool names, metadata) can
// contain those keys at any depth, so send such records with escaped keys and
// rebuild the own properties with `defineProperty`, which never touches the
// prototype chain.
const SUPERJSON_RESERVED_KEYS = ["__proto__", "constructor", "prototype"];
// No reserved key starts with this, so an escaped key is never reserved.
const ESCAPED_KEY_PREFIX = "$";

type JsonPrimitive = string | number | boolean | null;
// Typed as JSON because superjson requires that of a custom transformer's
// output. Leaves can still be values superjson annotates, such as dates.
type EscapedRecord = { [key: string]: SuperJSONResult["json"] };

const isJsonPrimitive = (value: unknown): value is JsonPrimitive =>
  value === null ||
  typeof value === "string" ||
  typeof value === "number" ||
  typeof value === "boolean";

const isPlainRecord = (value: unknown): value is Record<string, unknown> => {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return false;
  }
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
};

const isReservedPlainObject = (
  value: unknown,
): value is Record<string, unknown> =>
  isPlainRecord(value) &&
  SUPERJSON_RESERVED_KEYS.some((key) => Object.hasOwn(value, key));

const isReservedPrimitiveObject = (
  value: unknown,
): value is Record<string, JsonPrimitive> =>
  isReservedPlainObject(value) && Object.values(value).every(isJsonPrimitive);

const defineOwn = (
  record: Record<string, unknown>,
  key: string,
  value: unknown,
) => {
  Object.defineProperty(record, key, {
    value,
    enumerable: true,
    writable: true,
    configurable: true,
  });
};

const fromEntries = (entries: unknown): Record<string, unknown> => {
  if (!Array.isArray(entries)) {
    throw new TypeError(
      "Invalid reserved-key object payload: expected entries",
    );
  }
  const record: Record<string, unknown> = {};
  for (const entry of entries) {
    if (
      !Array.isArray(entry) ||
      entry.length !== 2 ||
      typeof entry[0] !== "string"
    ) {
      throw new TypeError(
        "Invalid reserved-key object payload: malformed entry",
      );
    }
    defineOwn(record, entry[0], entry[1]);
  }
  return record;
};

/**
 * Escapes a whole subtree in one pass: every key of every plain object gets
 * `ESCAPED_KEY_PREFIX`, so no reserved key is left for superjson to walk into
 * and the nesting depth stays that of the original value. Superjson then
 * annotates the remaining leaves (dates, decimals) inside the result and
 * restores them before `unescapeTree` runs.
 *
 * Containers are created fresh and dates and decimals are cloned, because a
 * value superjson sees twice gets a referential-equality path into the
 * escaped tree, which no longer exists once the records are rebuilt. A
 * circular reference is sent as `null`.
 */
const escapeTree = (value: unknown, ancestors: Set<object>): unknown => {
  if (value instanceof Date) return new Date(value.getTime());
  if (Decimal.isDecimal(value)) return new Decimal(value);
  if (!Array.isArray(value) && !isPlainRecord(value)) return value;
  if (ancestors.has(value)) return null;
  ancestors.add(value);
  try {
    if (Array.isArray(value)) {
      return value.map((item) => escapeTree(item, ancestors));
    }
    const escaped: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) {
      escaped[ESCAPED_KEY_PREFIX + key] = escapeTree(item, ancestors);
    }
    return escaped;
  } finally {
    ancestors.delete(value);
  }
};

// Input can annotate nodes inside an escaped tree as this transformer too, and
// superjson decodes those first. Returning containers that were already
// unescaped keeps every node to a single pass, so the cost stays linear.
const unescapedContainers = new WeakSet<object>();

const unescapeTree = (node: unknown): unknown => {
  if (
    typeof node === "object" &&
    node !== null &&
    unescapedContainers.has(node)
  ) {
    return node;
  }
  let unescaped: object;
  if (Array.isArray(node)) {
    unescaped = node.map(unescapeTree);
  } else if (isPlainRecord(node)) {
    const record: Record<string, unknown> = {};
    for (const key of Object.keys(node)) {
      if (!key.startsWith(ESCAPED_KEY_PREFIX)) {
        throw new TypeError(
          "Invalid reserved-key object payload: unescaped key",
        );
      }
      defineOwn(
        record,
        key.slice(ESCAPED_KEY_PREFIX.length),
        unescapeTree(node[key]),
      );
    }
    unescaped = record;
  } else {
    return node;
  }
  unescapedContainers.add(unescaped);
  return unescaped;
};

export const setUpSuperjson = () => {
  registerCustom<Decimal, string>(
    {
      isApplicable: (v): v is Decimal => Decimal.isDecimal(v),
      serialize: (v) => v.toJSON(),
      deserialize: (v) => new Decimal(v),
    },
    "decimal.js",
  );

  // Registered before the nested variant so records of primitives keep this
  // wire format, which clients from earlier builds can still read.
  registerCustom<Record<string, JsonPrimitive>, Array<[string, JsonPrimitive]>>(
    {
      isApplicable: isReservedPrimitiveObject,
      serialize: (v) => Object.entries(v),
      deserialize: (entries) =>
        fromEntries(entries) as Record<string, JsonPrimitive>,
    },
    "reserved-object-keys",
  );

  // Deserialization is a single walk with no nested superjson call, so the
  // cost of client-controlled input stays linear in its size.
  registerCustom<Record<string, unknown>, EscapedRecord>(
    {
      isApplicable: (v): v is Record<string, unknown> =>
        isReservedPlainObject(v),
      serialize: (v) => escapeTree(v, new Set()) as EscapedRecord,
      deserialize: (payload) => {
        if (!isPlainRecord(payload)) {
          throw new TypeError(
            "Invalid reserved-key object payload: expected an escaped record",
          );
        }
        return unescapeTree(payload) as Record<string, unknown>;
      },
    },
    "reserved-object-keys-nested",
  );
};
