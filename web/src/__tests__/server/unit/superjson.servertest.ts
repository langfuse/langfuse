import Decimal from "decimal.js";
import superjson from "superjson";
import { setUpSuperjson } from "@/src/utils/superjson";

const own = (record: Record<string, string>, key: string, value: string) => {
  Object.defineProperty(record, key, {
    value,
    enumerable: true,
    writable: true,
    configurable: true,
  });
};

describe("setUpSuperjson", () => {
  it("round-trips tool definition keys that superjson otherwise rejects", () => {
    setUpSuperjson();

    const toolDefinitions: Record<string, string> = {};
    own(toolDefinitions, "__proto__", '{"description":"","parameters":""}');
    own(toolDefinitions, "constructor", '{"description":"c","parameters":""}');
    own(toolDefinitions, "prototype", '{"description":"p","parameters":""}');
    own(
      toolDefinitions,
      "weather",
      '{"description":"forecast","parameters":""}',
    );

    const startTime = new Date("2020-01-01T00:00:00.000Z");
    const restored = superjson.deserialize<{
      startTime: Date;
      toolDefinitions: Record<string, string>;
    }>(
      superjson.serialize({
        startTime,
        toolDefinitions,
      }),
    );

    expect(restored.startTime).toEqual(startTime);
    expect(Object.keys(restored.toolDefinitions).sort()).toEqual([
      "__proto__",
      "constructor",
      "prototype",
      "weather",
    ]);
    expect(restored.toolDefinitions["__proto__"]).toBe(
      '{"description":"","parameters":""}',
    );
    expect(restored.toolDefinitions.weather).toBe(
      '{"description":"forecast","parameters":""}',
    );
    expect(Object.prototype).not.toHaveProperty("weather");
  });

  it("round-trips reserved keys with nested object and array values at any depth", () => {
    setUpSuperjson();

    const shared = { reused: true };
    const createdAt = new Date("2026-12-15T16:08:00.000Z");
    const datasetItem = {
      input: JSON.parse('{"constructor":{"a":1}}'),
      expectedOutput: JSON.parse('{"__proto__":[1,{"x":2}]}'),
      metadata: {
        deep: JSON.parse(
          '[{"prototype":{"constructor":{"__proto__":{"polluted":true}}}}]',
        ),
        typed: { constructor: { createdAt, cost: new Decimal("0.1") } },
        sharedRefs: { constructor: shared, other: shared },
      },
    };

    const restored = superjson.deserialize<typeof datasetItem>(
      JSON.parse(JSON.stringify(superjson.serialize(datasetItem))),
    );

    expect(restored).toEqual(datasetItem);
    expect(Object.hasOwn(restored.expectedOutput, "__proto__")).toBe(true);
    expect(Object.getPrototypeOf(restored.expectedOutput)).toBe(
      Object.prototype,
    );
    expect(restored.expectedOutput["__proto__"]).toEqual([1, { x: 2 }]);
    expect(
      restored.metadata.deep[0].prototype.constructor["__proto__"].polluted,
    ).toBe(true);
    expect(restored.metadata.typed.constructor.createdAt).toBeInstanceOf(Date);
    expect(restored.metadata.typed.constructor.cost).toBeInstanceOf(Decimal);
    expect(restored.metadata.sharedRefs.other).toEqual({ reused: true });
    expect(Object.prototype).not.toHaveProperty("polluted");
    expect(Object.prototype).not.toHaveProperty("a");
    expect(Object.prototype).not.toHaveProperty("x");
  });

  it("does not pollute Object.prototype from a crafted reserved-key payload", () => {
    setUpSuperjson();

    const restored = superjson.deserialize<Record<string, unknown>>({
      json: {
        $__proto__: { $polluted: true },
        $constructor: { $prototype: { $polluted: true } },
      },
      meta: { values: [["custom", "reserved-object-keys-nested"]] },
    });

    expect(Object.keys(restored)).toEqual(["__proto__", "constructor"]);
    expect(Object.getPrototypeOf(restored)).toBe(Object.prototype);
    expect(Object.prototype).not.toHaveProperty("polluted");
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it("decodes each node of a crafted reserved-key payload only once", () => {
    setUpSuperjson();

    // The inner annotation decodes first and yields `{ $k: 1 }`, which still
    // looks escaped; unescaping it again at every enclosing level would make
    // the cost quadratic in the nesting depth.
    const restored = superjson.deserialize<Record<string, unknown>>({
      json: { $x: { $$k: 1 } },
      meta: {
        values: [
          ["custom", "reserved-object-keys-nested"],
          { $x: [["custom", "reserved-object-keys-nested"]] },
        ],
      },
    });

    expect(restored).toEqual({ x: { $k: 1 } });
  });
});
