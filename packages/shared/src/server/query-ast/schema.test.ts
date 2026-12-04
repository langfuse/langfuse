import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { EVENTS_CORE_TRUNCATION_LIMIT } from "../clickhouse/eventsCoreTruncation";
import {
  EVENTS_CORE_TRUNCATIONS,
  REGISTRY_COLUMN_NAMES,
  TABLE_BIND_TYPES,
  TABLE_DATA_TYPES,
  DEDUP_SPECS,
} from "./schema";

describe("EVENTS_CORE_TRUNCATIONS", () => {
  // Statements of the canonical up migrations, in migration order.
  const dir = join(__dirname, "../../../clickhouse/migrations/canonical");
  const statements = readdirSync(dir)
    .filter((file) => file.endsWith(".up.sql"))
    .sort()
    .flatMap((file) => readFileSync(join(dir, file), "utf8").split(";"));

  it("matches the cuts of the latest events_core_mv query and the events_core lengths", () => {
    const mvQuery = statements.findLast((s) =>
      /events_core_mv\b[^;]*\b(AS|MODIFY QUERY)\s+SELECT\b/.test(s),
    );
    // `<expr> as <column>` select items: the columns the MV cuts.
    const cuts = Object.fromEntries(
      [...(mvQuery ?? "").matchAll(/^\s*(\S.*?) as (\w+),?$/gim)].map(
        ([, expression, column]) => [column, expression],
      ),
    );
    // `<column> UInt64 MATERIALIZED lengthUTF8(<cut column>)` on events_core.
    const lengths = statements
      .filter((s) =>
        /^\s*(CREATE TABLE|ALTER TABLE)[^;]*\bevents_core\s/.test(s),
      )
      .flatMap((s) => [
        ...s.matchAll(/(\w+) UInt64 MATERIALIZED lengthUTF8\((\w+)\)/g),
      ])
      .filter(([, , of]) => of in cuts)
      .map(([, column, of]) => [column, `lengthUTF8(${cuts[of]})`]);

    const n = EVENTS_CORE_TRUNCATION_LIMIT;
    const cut = {
      text: (column: string) => `leftUTF8(${column}, ${n})`,
      elements: (column: string) =>
        `arrayMap(v -> leftUTF8(v, ${n}), ${column})`,
    };
    const expected = Object.entries(EVENTS_CORE_TRUNCATIONS).map(
      ([column, t]) => [
        column,
        t.cut === "length"
          ? `lengthUTF8(${cut.text(t.of)})`
          : cut[t.cut](column),
      ],
    );
    expect({ ...cuts, ...Object.fromEntries(lengths) }).toEqual(
      Object.fromEntries(expected),
    );
  });
});

describe("table registry derivation", () => {
  it("derives coarse runtime column types per table for the type-check pass", () => {
    expect(TABLE_DATA_TYPES.events_core.total_cost).toBe("number");
    expect(TABLE_DATA_TYPES.events_core.environment).toBe("string");
    expect(TABLE_DATA_TYPES.traces.timestamp).toBe("date");
    expect(TABLE_DATA_TYPES.events_core.metadata_names).toBe("array");
    expect(TABLE_DATA_TYPES.topics.cost_details).toBe("map");
    expect(TABLE_DATA_TYPES.scores.is_deleted).toBe("number");
    expect(TABLE_DATA_TYPES.scores.metadata).toBe("map");
  });

  // The type-check pass matches `sum`/`avg` arguments by name only, which is
  // exact only while this holds. On a failure, rename the clashing column, or
  // make `validateTypeCompatibility` resolve the argument's relation.
  it("types no column name numeric on one table and non-numeric on another", () => {
    // Tables declaring `column`, numeric or not: `tablesWith("metadata", false)` → ["scores", "topics", …].
    const tablesWith = (column: string, numeric: boolean) =>
      Object.entries(TABLE_DATA_TYPES)
        .filter(
          ([, columns]) =>
            column in columns && (columns[column] === "number") === numeric,
        )
        .map(([table]) => table);
    const clashes = [...REGISTRY_COLUMN_NAMES]
      .filter(
        (column) =>
          tablesWith(column, true).length > 0 &&
          tablesWith(column, false).length > 0,
      )
      .map(
        (column) =>
          `${column}: numeric on ${tablesWith(column, true)}, non-numeric on ${tablesWith(column, false)}`,
      );
    expect(clashes).toEqual([]);
  });

  it("declares the events tables and billable_events none, the other ReplacingMergeTree tables perRead", () => {
    expect(DEDUP_SPECS.events_core).toEqual({ strategy: "none" });
    expect(DEDUP_SPECS.events_full).toEqual({ strategy: "none" });
    expect(DEDUP_SPECS.billable_events).toEqual({ strategy: "none" });
    for (const table of [
      "traces",
      "observations",
      "scores",
      "topics",
      "topic_facet_summaries",
      "topic_assignments",
    ]) {
      expect(DEDUP_SPECS[table]).toEqual({ strategy: "perRead" });
    }
  });

  it("derives ClickHouse bind types from the same column declarations", () => {
    expect(TABLE_BIND_TYPES.events_core.total_cost).toBe("Decimal(18, 12)");
    expect(TABLE_BIND_TYPES.scores.value).toBe("Float64");
    expect(TABLE_BIND_TYPES.scores.trace_id).toBe("String");
    expect(TABLE_BIND_TYPES.events_core.start_time).toBe("DateTime64(6)");
    expect(TABLE_BIND_TYPES.observations.start_time).toBe("DateTime64(3)");
  });
});
