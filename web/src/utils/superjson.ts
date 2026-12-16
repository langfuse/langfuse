import Decimal from "decimal.js";
import SuperJSON, { registerCustom, type SuperJSONResult } from "superjson";

// Superjson throws while walking an own key named `__proto__`, `constructor`,
// or `prototype`. Stored user JSON (dataset items, tool names, metadata) can
// contain those keys at any depth, so carry such records as entries and
// rebuild the own properties with `defineProperty`, which never touches the
// prototype chain.
const SUPERJSON_RESERVED_KEYS = ["__proto__", "constructor", "prototype"];

type JsonPrimitive = string | number | boolean | null;
// A `SuperJSONResult`, typed as the JSON object superjson requires a custom
// transformer to produce.
type NestedPayload = { [key: string]: SuperJSONResult["json"] };

const isJsonPrimitive = (value: unknown): value is JsonPrimitive =>
  value === null ||
  typeof value === "string" ||
  typeof value === "number" ||
  typeof value === "boolean";

const isReservedPlainObject = (
  value: unknown,
): value is Record<string, unknown> => {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return false;
  }
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return false;
  return SUPERJSON_RESERVED_KEYS.some((key) => Object.hasOwn(value, key));
};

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

// Re-entering the same object means a circular reference; superjson would
// otherwise recurse forever through the nested `serialize` call. The back
// reference is sent as `null`.
const serializingNested = new WeakSet<object>();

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

  // Nested values are serialized with their own superjson call so dates,
  // decimals and further reserved-key records keep their annotations. The
  // JSON copy drops shared references from that result: the outer walker
  // would otherwise emit referential-equality paths into the entries, which
  // no longer exist once they are rebuilt into a record.
  registerCustom<Record<string, unknown> | null, NestedPayload>(
    {
      isApplicable: (v): v is Record<string, unknown> =>
        isReservedPlainObject(v),
      serialize: (v) => {
        if (v === null || serializingNested.has(v)) return { json: null };
        serializingNested.add(v);
        try {
          return JSON.parse(
            JSON.stringify(SuperJSON.serialize(Object.entries(v))),
          ) as NestedPayload;
        } finally {
          serializingNested.delete(v);
        }
      },
      deserialize: (payload) => {
        if (
          payload === null ||
          typeof payload !== "object" ||
          Array.isArray(payload)
        ) {
          throw new TypeError(
            "Invalid reserved-key object payload: expected superjson result",
          );
        }
        const entries = SuperJSON.deserialize(
          payload as unknown as SuperJSONResult,
        );
        return entries === null ? null : fromEntries(entries);
      },
    },
    "reserved-object-keys-nested",
  );
};
