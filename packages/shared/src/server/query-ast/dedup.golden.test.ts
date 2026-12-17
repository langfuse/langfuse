// Runs `dedup(…, "latest")` on ReplacingMergeTree tables whose rows have
// unmerged versions, and pins that it returns the rows FINAL returns.

import { describe, expect, it } from "vitest";

import {
  clickhouseLocalAvailable,
  executeClickhouseLocal,
  substituteNamedParams,
} from "../repositories/__tests__/goldenHarness";
import { compileClickhouseQuery, type ClickhouseCompilable } from "./compile";
import { getClickhouseKysely } from "./dialect";
import {
  aliasRef,
  arrayJoin,
  dedup,
  limitBy,
  withoutDedup,
} from "./extensions";
import type { LatestDedupTable } from "./schema";
import { TEST_FIXTURE_REASON } from "./__tests__/testFixtureReason";

const describeWithClickhouseLocal = clickhouseLocalAvailable()
  ? describe
  : describe.skip;

if (!clickhouseLocalAvailable()) {
  console.warn(
    "[dedup] `clickhouse local` unavailable — skipping row-level dedup checks.",
  );
}

// One INSERT per version, merges stopped, so every version stays in its own
// part and only FINAL or the lowering collapses them. Project `q` writes a
// newer version of `t1` and `s1`, which project `p` must not see.
//   t1: name a → b, tags [x] → [x, y];  t2: c;  t3: d, no tags, no scores.
//   s1 (t1): 10 → 20;  s2 (t1): 5;  s3 (t2): 30 → 1.
const FIXTURE = [
  "CREATE TABLE traces (project_id String, timestamp DateTime64(3), id String, name String, tags Array(String), event_ts DateTime64(3)) ENGINE = ReplacingMergeTree(event_ts) ORDER BY (project_id, toDate(timestamp), id)",
  "CREATE TABLE scores (project_id String, timestamp DateTime64(3), id String, name String, value Float64, trace_id Nullable(String), event_ts DateTime64(3)) ENGINE = ReplacingMergeTree(event_ts) ORDER BY (project_id, toDate(timestamp), name, id)",
  "SYSTEM STOP MERGES traces",
  "SYSTEM STOP MERGES scores",
  ...[
    "('p', '2024-01-01 10:00:00', 't1', 'a', ['x'], '2024-01-01 00:00:01')",
    "('p', '2024-01-01 10:00:00', 't1', 'b', ['x', 'y'], '2024-01-01 00:00:02')",
    "('p', '2024-01-01 10:00:00', 't2', 'c', ['z'], '2024-01-01 00:00:01')",
    "('p', '2024-01-01 10:00:00', 't3', 'd', [], '2024-01-01 00:00:01')",
    "('q', '2024-01-01 10:00:00', 't1', 'q', ['q'], '2024-01-01 00:00:03')",
  ].map((row) => `INSERT INTO traces VALUES ${row}`),
  ...[
    "('p', '2024-01-01 10:00:00', 's1', 'acc', 10, 't1', '2024-01-01 00:00:01')",
    "('p', '2024-01-01 10:00:00', 's1', 'acc', 20, 't1', '2024-01-01 00:00:02')",
    "('p', '2024-01-01 10:00:00', 's2', 'acc', 5, 't1', '2024-01-01 00:00:01')",
    "('p', '2024-01-01 10:00:00', 's3', 'acc', 30, 't2', '2024-01-01 00:00:01')",
    "('p', '2024-01-01 10:00:00', 's3', 'acc', 1, 't2', '2024-01-01 00:00:02')",
    "('q', '2024-01-01 10:00:00', 's1', 'acc', 99, 't1', '2024-01-01 00:00:03')",
  ].map((row) => `INSERT INTO scores VALUES ${row}`),
]
  .map((statement) => `${statement};`)
  .join("\n");

type Mode = "final" | "latest" | "none";

/** `tables`' dedup stated as `mode`. */
function stated(mode: Mode, tables: LatestDedupTable[]) {
  if (mode === "final") return dedup(tables, "final");
  if (mode === "latest") return dedup(tables, "latest");
  return withoutDedup(tables, TEST_FIXTURE_REASON);
}

const db = getClickhouseKysely();

/** The rows `query` returns for project `p`, each tab-joined, sorted. */
function rowsOf(query: ClickhouseCompilable): string[] {
  const { sql, params } = compileClickhouseQuery(query, "p");
  const output = executeClickhouseLocal(
    `${FIXTURE}\n${substituteNamedParams(sql, params)} FORMAT TSV`,
  );
  return output.split("\n").sort();
}

const tracesJoinScores = (mode: Mode) =>
  db.selectFrom("traces as t").$call(stated(mode, ["traces", "scores"]));

/**
 * Each read shape: `final` and `latest` return `rows`; `none` returns other
 * rows, since the shape sees old versions.
 */
const SHAPES: ReadonlyArray<
  [string, (mode: Mode) => ClickhouseCompilable, string[]]
> = [
  [
    // s3's old version passes; its latest does not.
    "a WHERE on a mutable column",
    (mode) =>
      db
        .selectFrom("scores as s")
        .$call(stated(mode, ["scores"]))
        .select("s.id")
        .where("s.value", ">", 15),
    ["s1"],
  ],
  [
    "a select alias named as the version",
    (mode) =>
      db
        .selectFrom("scores as s")
        .$call(stated(mode, ["scores"]))
        .select(["s.id", "s.value as event_ts"])
        .orderBy(aliasRef("event_ts")),
    ["s1\t20", "s2\t5", "s3\t1"],
  ],
  [
    "a select alias named as a key column",
    (mode) =>
      db
        .selectFrom("scores as s")
        .$call(stated(mode, ["scores"]))
        .select(["s.trace_id as id", "s.value"]),
    ["t1\t20", "t1\t5", "t2\t1"],
  ],
  [
    "an ARRAY JOIN",
    (mode) =>
      db
        .selectFrom("traces as t")
        .$call(stated(mode, ["traces"]))
        .$call(arrayJoin((eb) => ({ tag: eb.ref("t.tags") })))
        .select(["t.id", aliasRef("tag").as("tag")]),
    ["t1\tx", "t1\ty", "t2\tz"],
  ],
  [
    "a window aggregate",
    (mode) =>
      db
        .selectFrom("scores as s")
        .$call(stated(mode, ["scores"]))
        .select((eb) => ["s.id", eb.fn.max("s.value").over().as("m")]),
    ["s1\t20", "s2\t20", "s3\t20"],
  ],
  [
    "a union",
    (mode) =>
      db
        .selectFrom("scores as s")
        .$call(stated(mode, ["scores"]))
        .select(["s.id", "s.value"])
        .where("s.value", ">", 15)
        .unionAll(
          db
            .selectFrom("scores as s")
            .$call(stated(mode, ["scores"]))
            .select(["s.id", "s.value"])
            .where("s.value", "<", 10),
        ),
    ["s1\t20", "s2\t5", "s3\t1"],
  ],
  [
    // One row per trace, its highest value: a LIMIT BY on a column outside
    // the key keeps an old version that sorts first (the fixture's s3 at 30).
    "a caller LIMIT BY",
    (mode) =>
      db
        .selectFrom("scores as s")
        .$call(stated(mode, ["scores"]))
        .select(["s.trace_id", "s.value"])
        .orderBy("s.value", "desc")
        .$call(limitBy({ count: 1, columns: (eb) => [eb.ref("s.trace_id")] })),
    ["t1\t20", "t2\t1"],
  ],
  [
    "an inner JOIN item",
    (mode) =>
      tracesJoinScores(mode)
        .innerJoin("scores as s", (join) =>
          join.onRef("s.trace_id", "=", "t.id"),
        )
        .select(["t.name", "s.id"])
        .where("s.value", ">", 15),
    ["b\ts1"],
  ],
  [
    // Every version of t1's scores fails the WHERE, which holds on the
    // defaults of a null-extended row (`value` 0): narrowing the seek by it
    // would turn t1's dropped rows into a null-extended one that passes.
    "a LEFT JOIN with a WHERE on the joined side",
    (mode) =>
      tracesJoinScores(mode)
        .leftJoin("scores as s", (join) =>
          join.onRef("s.trace_id", "=", "t.id"),
        )
        .select(["t.id", "s.value"])
        .where((eb) => eb.or([eb("s.value", "<", 1), eb("s.value", "=", 30)])),
    ["t3\t0"],
  ],
  [
    "a LEFT JOIN with an ON on the joined side",
    (mode) =>
      tracesJoinScores(mode)
        .leftJoin("scores as s", (join) =>
          join.onRef("s.trace_id", "=", "t.id").on("s.value", ">", 15),
        )
        .select(["t.id", "s.value"]),
    ["t1\t20", "t2\t0", "t3\t0"],
  ],
];

describeWithClickhouseLocal(
  'dedup(…, "latest") returns the rows FINAL returns',
  () => {
    it.each(SHAPES)("%s", (_shape, build, rows) => {
      expect(rowsOf(build("final"))).toEqual(rows);
      expect(rowsOf(build("latest"))).toEqual(rows);
      expect(rowsOf(build("none"))).not.toEqual(rows);
    });

    // The FROM item is null-extended for t3, so the WHERE narrows no seek.
    // Tenancy scopes the plain FINAL `s` in the right join's ON, which keeps
    // the null-extended rows; `latest` scopes it inside its subquery. The
    // reference is the same join written LEFT.
    it("a FROM item under a RIGHT JOIN", () => {
      const rightJoin = (mode: Mode) =>
        db
          .selectFrom("scores as s")
          .$call(stated(mode, ["traces", "scores"]))
          .rightJoin("traces as t", (join) =>
            join.onRef("t.id", "=", "s.trace_id"),
          )
          .select(["t.id", "s.value"])
          .where("t.project_id", "=", "p")
          .where("s.value", "<=", 1);
      const leftJoin = tracesJoinScores("final")
        .leftJoin("scores as s", (join) =>
          join.onRef("s.trace_id", "=", "t.id"),
        )
        .select(["t.id", "s.value"])
        .where("s.value", "<=", 1);
      expect(rowsOf(leftJoin)).toEqual(["t2\t1", "t3\t0"]);
      expect(rowsOf(rightJoin("latest"))).toEqual(["t2\t1", "t3\t0"]);
      expect(rowsOf(rightJoin("final"))).toEqual(["t2\t1", "t3\t0"]);
    });
  },
);
