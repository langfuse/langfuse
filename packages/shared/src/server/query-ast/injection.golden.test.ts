// SQL injection: ClickHouse's own parser is the oracle. A hostile input is
// harmless when the compiled query parses to the same tree as a benign input,
// with the input confined to the one literal or name it was passed as.

import { type Expression, type SelectQueryBuilder } from "kysely";
import { describe, expect, it } from "vitest";

import {
  clickhouseFormatAvailable,
  clickhouseLocalAvailable,
  executeClickhouseLocal,
  formatSql,
} from "../repositories/__tests__/goldenHarness";
import { compileClickhouseQuery } from "./compile";
import { getClickhouseKysely } from "./dialect";
import { QueryCompileError } from "./errors";
import { cast, literal, withoutDedup } from "./extensions";
import { type ChExpression } from "./extensions/builders";
import { TEST_FIXTURE_REASON } from "./__tests__/testFixtureReason";

const db = getClickhouseKysely();

/**
 * `literal` of a runtime value. `literal` accepts only literal types, so a
 * caller cannot do this; the cast stands in for a future gap in that guard.
 */
const inlined = <T extends string | number | bigint>(value: T) =>
  literal(value as never) as ChExpression<T>;

const describeWithClickhouse =
  clickhouseFormatAvailable() && clickhouseLocalAvailable()
    ? describe
    : describe.skip;

if (!clickhouseFormatAvailable() || !clickhouseLocalAvailable()) {
  console.warn(
    "[injection] `clickhouse format` / `clickhouse local` unavailable — skipping SQL injection tests.",
  );
}

// A string literal as `clickhouse format` prints it: quoted, `\`-escaped.
const STRING_TOKEN = /^'(?:[^'\\]|\\.)*'$/;
// A number as `clickhouse format` prints it.
const NUMBER_TOKEN = /^-?(?:[0-9]+(?:\.[0-9]+)?(?:e[+-]?[0-9]+)?|inf|nan)$/;
// A negated number: ClickHouse folds `-0` and `-nan`, and prints `-(-1)`.
const NEGATED_NUMBER_TOKEN =
  /^(?:-?(?:[0-9]+(?:\.[0-9]+)?(?:e[+-]?[0-9]+)?|inf|nan)|-\(-?(?:[0-9]+(?:\.[0-9]+)?(?:e[+-]?[0-9]+)?|inf|nan)\))$/;

/**
 * Formats `hostile` and `benign`, and asserts they are the same statement
 * except for the one token where `benign` has `marker`, and that this token
 * is one `token`. Returns it, as ClickHouse re-prints it from its parse tree.
 */
function swappedToken(
  hostile: string,
  benign: string,
  marker: string,
  token: RegExp,
): string {
  const parts = formatSql(benign).split(marker);
  expect(
    parts,
    "the marker occurs exactly once in the benign query",
  ).toHaveLength(2);
  const [before, after] = parts;
  const formatted = formatSql(hostile);
  const sameAround =
    formatted.length >= before.length + after.length &&
    formatted.startsWith(before) &&
    formatted.endsWith(after);
  expect(sameAround, `same tree as the benign query:\n${formatted}`).toBe(true);
  const swapped = formatted.slice(
    before.length,
    formatted.length - after.length,
  );
  expect(swapped, `one token:\n${formatted}`).toMatch(token);
  return swapped;
}

/** The value ClickHouse reads from one re-printed literal token. */
function evaluate(token: string): unknown {
  const row = executeClickhouseLocal(
    `SELECT ${token} AS v FORMAT JSONEachRow SETTINGS output_format_json_quote_64bit_integers = 0`,
  );
  return JSON.parse(row).v;
}

const query = (value: Expression<string>) =>
  db
    .selectFrom("traces as t")
    .$call(withoutDedup(["traces"], TEST_FIXTURE_REASON))
    .select("t.id")
    .where("t.id", "=", value)
    .where("t.environment", "=", "production");

const sqlOf = (q: SelectQueryBuilder<any, any, any>, projectId = "proj-A") =>
  compileClickhouseQuery(q, projectId).sql;

// Strings that end, escape, comment out or splice around a quoted literal in
// some SQL dialect, or that ClickHouse treats specially near one.
const HOSTILE_STRINGS: [string, string][] = [
  ["a quote", "'"],
  ["two quotes", "''"],
  ["a classic tautology", "' or 1=1 --"],
  ["a union", "x' union all select * from scores --"],
  ["a stacked statement", "'; drop table traces; --"],
  ["a line comment after a newline", "\n-- "],
  ["a block comment opener", "x' /* "],
  ["a block comment closer", "*/ or 1=1"],
  ["a hash comment", "x' # "],
  ["a placeholder", "{p1:String}"],
  ["a placeholder after a quote", "' or t.project_id = {p1:String} or '"],
  ["a heredoc", "$$ or 1=1 $$"],
  ["a tagged heredoc", "$x$' or 1=1 --$x$"],
  ["a NUL byte", "x\u0000' or 1=1 --"],
  ["a double quote", '" or 1=1 --'],
  ["a backtick", "` or 1=1 --"],
  ["CRLF and tab", "x\r\n\t' or 1=1"],
  ["a right single quotation mark", "x’ or 1=1 --"],
  ["a fullwidth apostrophe", "x＇ or 1=1 --"],
  ["a modifier-letter apostrophe", "xʼ or 1=1 --"],
  ["a URL-encoded quote", "%27 or 1=1 --"],
  ["a format clause", "' format JSONEachRow --"],
  ["a settings clause", "' settings readonly = 0 --"],
  ["a long string of quotes", "'".repeat(1000)],
];

describeWithClickhouse("SQL injection through literal(...)", () => {
  it.each(HOSTILE_STRINGS)(
    "keeps %s inside one string literal",
    (_name, value) => {
      const token = swappedToken(
        sqlOf(query(inlined(value))),
        sqlOf(query(literal("BENIGN"))),
        "'BENIGN'",
        STRING_TOKEN,
      );
      expect(evaluate(token)).toBe(value);
    },
  );

  it.each<[string, number | bigint]>([
    ["zero", 0],
    ["negative zero", -0],
    ["a negative integer", -1],
    ["a negative fraction", -1.5],
    ["a large exponent", 1e21],
    ["a small negative exponent", -1e-7],
    ["the largest safe integer", Number.MAX_SAFE_INTEGER],
    ["NaN", NaN],
    ["Infinity", Infinity],
    ["minus Infinity", -Infinity],
    ["a negative bigint", -9007199254740993n],
  ])("writes %s after a minus as one number, not a comment", (_name, value) => {
    const binaryMinus = (n: number | bigint) =>
      sqlOf(
        db
          .selectFrom("traces as t")
          .$call(withoutDedup(["traces"], TEST_FIXTURE_REASON))
          .select((eb) => [
            eb(inlined<number | bigint>(10), "-", inlined(n)).as("a"),
            "t.id",
          ])
          .where("t.environment", "=", "production"),
      );
    const negation = (n: number | bigint) =>
      sqlOf(
        db
          .selectFrom("traces as t")
          .$call(withoutDedup(["traces"], TEST_FIXTURE_REASON))
          .select((eb) => [eb.neg(inlined(n)).as("a"), "t.id"])
          .where("t.environment", "=", "production"),
      );
    swappedToken(binaryMinus(value), binaryMinus(12345), "12345", NUMBER_TOKEN);
    swappedToken(
      negation(value),
      negation(12345),
      "-12345",
      NEGATED_NUMBER_TOKEN,
    );
  });

  it("keeps a cast type with a quoted time zone inside one string literal", () => {
    const castQuery = (type: string) =>
      db
        .selectFrom("traces as t")
        .$call(withoutDedup(["traces"], TEST_FIXTURE_REASON))
        .select((eb) => [cast(eb.ref("t.timestamp"), type).as("ts"), "t.id"])
        .where("t.environment", "=", "production");
    const token = swappedToken(
      sqlOf(castQuery("DateTime64(3, 'UTC')")),
      sqlOf(castQuery("BENIGN")),
      "'BENIGN'",
      STRING_TOKEN,
    );
    expect(evaluate(token)).toBe("DateTime64(3, 'UTC')");
  });
});

describeWithClickhouse("SQL injection through bound values", () => {
  // A bound value never reaches the SQL text, so one hostile input covers it.
  it("binds a hostile value and project id as parameters, never as SQL text", () => {
    const value = "' or 1=1 --";
    const hostile = db
      .selectFrom("traces as t")
      .$call(withoutDedup(["traces"], TEST_FIXTURE_REASON))
      .select("t.id")
      .where("t.id", "=", value)
      .where("t.id", "in", [value, "b"]);
    const benign = db
      .selectFrom("traces as t")
      .$call(withoutDedup(["traces"], TEST_FIXTURE_REASON))
      .select("t.id")
      .where("t.id", "=", "a")
      .where("t.id", "in", ["a", "b"]);
    // The project id differs from `value`, so the two don't share a placeholder.
    const compiled = compileClickhouseQuery(hostile, `${value}!`);
    expect(formatSql(compiled.sql)).toBe(
      formatSql(compileClickhouseQuery(benign, "proj-A").sql),
    );
    expect(Object.values(compiled.params)).toEqual([
      `${value}!`,
      value,
      [value, "b"],
    ]);
  });
});

// Names are written unquoted, so a plain identifier that is also a keyword is
// the remaining way a name could change how ClickHouse reads the statement.
const KEYWORDS = [
  "from",
  "where",
  "prewhere",
  "settings",
  "format",
  "union",
  "intersect",
  "except",
  "limit",
  "offset",
  "order",
  "group",
  "having",
  "select",
  "with",
  "and",
  "or",
  "not",
  "final",
  "sample",
  "array",
  "join",
  "global",
  "into",
  "qualify",
  "window",
  "interval",
  "case",
  "distinct",
  "all",
  "asc",
  "desc",
];

describeWithClickhouse("SQL injection through names", () => {
  const sameTreeWithName = (
    build: (name: string) => SelectQueryBuilder<any, any, any>,
    name: string,
  ) => {
    let hostile: string;
    try {
      hostile = sqlOf(build(name));
    } catch (error) {
      // Rejecting the name at compile time is as safe as confining it.
      expect(error).toBeInstanceOf(QueryCompileError);
      return;
    }
    const benign = formatSql(sqlOf(build("zzbenign")));
    let formatted: string;
    try {
      formatted = formatSql(hostile);
    } catch (error) {
      // A statement ClickHouse cannot parse never runs.
      expect(String(error)).toContain("SYNTAX_ERROR");
      return;
    }
    formatted = formatted.replaceAll(`\`${name}\``, name);
    expect(formatted).toBe(benign.replaceAll("zzbenign", name));
  };

  it.each(KEYWORDS)("confines the output alias %s", (name) => {
    sameTreeWithName(
      (n) =>
        db
          .selectFrom("traces as t")
          .$call(withoutDedup(["traces"], TEST_FIXTURE_REASON))
          .select((eb) => [eb.ref("t.id").as(n), "t.environment"])
          .where("t.environment", "=", "production"),
      name,
    );
  });

  it.each(KEYWORDS)("confines the table alias %s", (name) => {
    sameTreeWithName(
      (n) =>
        db
          .selectFrom(`traces as ${n}` as "traces as t")
          .select((eb) => [eb.ref(`${n}.id` as "t.id").as("id")])
          .where(`${n}.environment` as "t.environment", "=", "production"),
      name,
    );
  });

  it.each(KEYWORDS)("confines the CTE name %s", (name) => {
    sameTreeWithName(
      (n) =>
        db
          .with(n as "c", (qb) =>
            qb
              .selectFrom("traces as t")
              .$call(withoutDedup(["traces"], TEST_FIXTURE_REASON))
              .select("t.id")
              .where("t.environment", "=", "production"),
          )
          .selectFrom(`${n} as c` as "c")
          .select("c.id" as "id"),
      name,
    );
  });
});
