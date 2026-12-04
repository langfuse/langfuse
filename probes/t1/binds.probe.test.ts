import { describe, expect, it } from "vitest";

import { compileClickhouseQuery } from "./compile";
import { getClickhouseKysely } from "./dialect";

const projectId = "proj-1";

function compile(builder: Parameters<typeof compileClickhouseQuery>[0]) {
  return compileClickhouseQuery(builder, projectId);
}

// Values bound to placeholders of one ClickHouse type, in SQL order.
function boundValues(
  { sql, params }: { sql: string; params: Record<string, unknown> },
  type: string,
) {
  const escaped = type.replace(/[()]/g, "\\$&");
  return [...sql.matchAll(new RegExp(`\\{(p\\d+):${escaped}\\}`, "g"))].map(
    ([, name]) => params[name],
  );
}

const metadataIn = (values: Array<Record<string, string>>) =>
  compile(
    getClickhouseKysely()
      .selectFrom("scores")
      .select("id")
      .where((eb) => eb.or(values.map((value) => eb("metadata", "=", value)))),
  );

describe("probe: Map binds", () => {
  it("reference: two different object values bind separately", () => {
    expect(
      boundValues(metadataIn([{ k: "a" }, { k: "b" }]), "Map(String, String)"),
    ).toEqual([{ k: "a" }, { k: "b" }]);
  });

  it("stress: every placeholder carries the value bound at its position", () => {
    const values = [{ k: "a" }, { k: "b" }, { k: "a" }, { k: "c", j: "d" }];
    expect(boundValues(metadataIn(values), "Map(String, String)")).toEqual(
      values,
    );
  });

  it("stress: objects that differ only in an extra key stay distinct", () => {
    expect(
      boundValues(
        metadataIn([{ k: "a" }, { k: "a", extra: "x" }]),
        "Map(String, String)",
      ),
    ).toEqual([{ k: "a" }, { k: "a", extra: "x" }]);
  });

  it("stress: objects that differ only in a value with special characters stay distinct", () => {
    const values = [{ k: '"a"' }, { k: "a" }, { k: "[object Object]" }];
    expect(boundValues(metadataIn(values), "Map(String, String)")).toEqual(
      values,
    );
  });

  it("stress: strings and dates still bind per value next to object binds", () => {
    const first = new Date("2026-01-01T00:00:00.000Z");
    const second = new Date("2026-02-01T00:00:00.000Z");
    const compiled = compile(
      getClickhouseKysely()
        .selectFrom("scores")
        .select("id")
        .where((eb) =>
          eb.and([
            eb.or([
              eb("metadata", "=", { k: "a" }),
              eb("metadata", "=", { k: "b" }),
            ]),
            eb.or([eb("name", "=", "x"), eb("name", "=", "y")]),
            eb("timestamp", ">=", first),
            eb("timestamp", "<", second),
          ]),
        ),
    );
    expect(boundValues(compiled, "Map(String, String)")).toEqual([
      { k: "a" },
      { k: "b" },
    ]);
    expect(boundValues(compiled, "String")).toEqual(
      expect.arrayContaining(["x", "y"]),
    );
    expect(boundValues(compiled, "DateTime64(3)")).toEqual([
      "2026-01-01 00:00:00.000",
      "2026-02-01 00:00:00.000",
    ]);
  });
});
