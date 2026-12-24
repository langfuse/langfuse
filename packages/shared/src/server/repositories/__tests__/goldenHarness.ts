/* oxlint-disable no-param-reassign -- baseline before rule enablement */
import { spawnSync } from "child_process";
import { homedir } from "os";
import { join } from "path";
import { Readable } from "stream";

import { beforeEach, describe } from "vitest";

import type * as ClickhouseModule from "../clickhouse";

/**
 * Golden-SQL recording/diff harness for the query-builder AST refactor.
 *
 * The query-builder AST refactor migrates repository call sites one family at a
 * time. Every migration must prove that the AST-compiled SQL is equivalent to
 * the SQL emitted today. This harness captures that "today" baseline once and
 * lets each later migration replay through it.
 *
 * Two independent pieces, both server-only and test-scoped:
 *
 *   1. Capture — {@link buildClickhouseMock} replaces the six exec functions in
 *      `repositories/clickhouse.ts` with recorders that push `(fn, query,
 *      params, tags)` into {@link capturedQueries} and return benign empty
 *      results. A test drives a real repository function with fixed inputs; the
 *      SQL it would have sent is captured without touching a ClickHouse server.
 *
 *   2. Golden check — {@link normalizeCapturedQueries} normalizes each captured
 *      query so two structurally-equal statements compare equal regardless of
 *      formatting or param naming: it pipes the SQL through `clickhouse format`
 *      (via `clickhouse-local`'s multi-binary — no server state) and rewrites
 *      param placeholders to positional tokens (today's are random-suffixed at
 *      several sites). The normalized value is what a Vitest snapshot stores.
 *
 * `system.query_log` is a corpus-discovery source only, never a harness source.
 */

/**
 * A single exec-seam call captured in test mode.
 *
 * We capture only the SQL text, its params, and the tags — the parts the AST
 * compiler is responsible for producing. Every other `ClickhouseQueryOpts`
 * field (`clickhouseSettings`, `preferredClickhouseService`,
 * `useMultipartParamsAuto`, …) is a client-side execution/routing knob that
 * doesn't change the query text ClickHouse parses, so it's intentionally left
 * out of the baseline.
 *
 * `queryClickhouseExecRaw` is the one exception: its real seam sends
 * `${query}\nFORMAT ${format}`, so `format` is part of the wire-level query
 * text. The recorder folds it into the captured query the same way, so two
 * exec-raw calls differing only in `format` snapshot differently.
 */
export type CapturedQuery = {
  /** Which of the six exec functions the repository called. */
  fn: string;
  query: string;
  params?: Record<string, unknown>;
  /** The `tags` bag, whose `route` identifies the call site (see queryTags.ts). */
  tags?: unknown;
};

/** Module-singleton capture store. Same instance for the mock and the test. */
export const capturedQueries: CapturedQuery[] = [];

/**
 * Rows `queryClickhouse` returns, one entry per call, in call order. Lets a
 * test reach a query that runs only when an earlier one returned rows (e.g. a
 * two-step read that stops on an empty first page). Calls past the queue get
 * the default empty result.
 */
const queuedQueryResults: unknown[][] = [];

export function queueQueryResult(rows: unknown[]): void {
  queuedQueryResults.push(rows);
}

export function resetCaptures(): void {
  capturedQueries.length = 0;
  queuedQueryResults.length = 0;
}

function capture(
  fn: string,
  opts: { query: string; params?: Record<string, unknown>; tags?: unknown },
): void {
  capturedQueries.push({
    fn,
    query: opts.query,
    params: opts.params,
    tags: opts.tags,
  });
}

/**
 * Build the mock module object for `vi.mock("../repositories/clickhouse")`.
 * Spreads the real module so non-exec exports (`upsertClickhouse`, error
 * classes, re-exports) keep working, then overrides the six read/exec seams
 * with recorders. Each recorder honors its original signature — arrays,
 * async generators, and the exec-raw stream shape — so callers that iterate or
 * read a stream don't blow up while being recorded.
 */
export function buildClickhouseMock(
  actual: typeof ClickhouseModule,
): typeof ClickhouseModule {
  return {
    ...actual,
    queryClickhouse: async (opts) => {
      capture("queryClickhouse", opts);
      return queuedQueryResults.shift() ?? [];
    },
    queryClickhouseStream: async function* (opts) {
      capture("queryClickhouseStream", opts);
      yield* [];
    },
    queryClickhouseStreamRawText: async function* (opts) {
      capture("queryClickhouseStreamRawText", opts);
      yield* [];
    },
    queryClickhouseWithProgress: async function* (opts) {
      capture("queryClickhouseWithProgress", opts);
      yield* [];
    },
    queryClickhouseExecRaw: async (opts) => {
      capture("queryClickhouseExecRaw", {
        ...opts,
        query: `${opts.query}\nFORMAT ${opts.format}`,
      });
      return {
        queryId: "golden-harness",
        stream: Readable.from([]),
        responseHeaders: {},
      };
    },
    commandClickhouse: async (opts) => {
      capture("commandClickhouse", opts);
    },
  } as typeof ClickhouseModule;
}

/** The normalized form of one captured query — the unit a golden snapshot holds. */
export type GoldenQuery = {
  fn: string;
  /** `route` tag if the call site set one, else `"unknown"`. */
  route: string;
  /** Formatted (via `clickhouse format`) and param-normalized SQL. */
  sql: string;
  /** Params bound by the query, keyed by their positional token; only those
   * actually referenced in the SQL are kept (unreferenced binds are no-ops). */
  params: Record<string, unknown>;
};

// The `clickhouse` multi-binary's `format` subcommand. Not `clickhouse-local`,
// which forces local mode and won't accept `format` as a subcommand. Prefer
// CLICKHOUSE_BIN, then PATH, then a user-local install — the PATH binary in
// some agent VMs is a docker wrapper that cannot run `format`.
function resolveClickhouseBin(): string {
  const candidates = [
    process.env.CLICKHOUSE_BIN,
    "clickhouse",
    join(homedir(), ".local/bin/clickhouse"),
  ].filter((bin): bin is string => Boolean(bin));

  for (const bin of candidates) {
    try {
      const res = spawnSync(bin, ["format"], {
        input: "SELECT 1",
        encoding: "utf8",
      });
      if (res.status === 0) return bin;
    } catch {
      // try the next candidate
    }
  }
  return "clickhouse";
}

const clickhouseBin = resolveClickhouseBin();

let formatAvailability: boolean | undefined;

/**
 * Whether `clickhouse format` can run here. The golden check needs it;
 * {@link describeGolden} gates suites on it so a machine (or CI job) without
 * the binary skips rather than passing an unnormalized comparison.
 */
export function clickhouseFormatAvailable(): boolean {
  if (formatAvailability !== undefined) return formatAvailability;
  try {
    const res = spawnSync(clickhouseBin, ["format"], {
      input: "SELECT 1",
      encoding: "utf8",
    });
    formatAvailability = res.status === 0;
  } catch {
    formatAvailability = false;
  }
  return formatAvailability;
}

/**
 * Canonicalize SQL through `clickhouse format` (whitespace, parenthesization,
 * keyword casing). Uses the `clickhouse` multi-binary's `format` subcommand,
 * which `clickhouse-local` provides — no server, no state. Throws on a parse
 * error so malformed SQL fails the test instead of comparing raw.
 */
export function formatSql(sql: string): string {
  const res = spawnSync(clickhouseBin, ["format"], {
    input: sql,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  if (res.error) throw res.error;
  if (res.status !== 0) {
    throw new Error(
      `clickhouse format failed (status ${res.status}): ${res.stderr?.trim()}\n--- SQL ---\n${sql}`,
    );
  }
  return res.stdout.trimEnd();
}

const BATCH_SEPARATOR = "SELECT 'golden_harness_batch_separator'";

/**
 * {@link formatSql} for many statements in one `clickhouse format` process,
 * in input order. A statement must not contain the separator select.
 */
export function formatSqlBatch(sqls: readonly string[]): string[] {
  if (sqls.length === 0) return [];
  const res = spawnSync(clickhouseBin, ["format", "--multiquery"], {
    input: sqls.join(`;\n${BATCH_SEPARATOR};\n`) + ";",
    encoding: "utf8",
    maxBuffer: 256 * 1024 * 1024,
  });
  if (res.error) throw res.error;
  if (res.status !== 0) {
    throw new Error(
      `clickhouse format failed (status ${res.status}): ${res.stderr?.trim()}`,
    );
  }
  const formatted = res.stdout
    .split(new RegExp(`;\\s*${BATCH_SEPARATOR}\\s*;`))
    .map((sql) => sql.trim().replace(/\s*;$/, ""));
  if (formatted.length !== sqls.length) {
    throw new Error(
      `clickhouse format returned ${formatted.length} statements for ${sqls.length}.`,
    );
  }
  return formatted;
}

let localAvailability: boolean | undefined;

/** Whether `clickhouse local` can execute a query on this machine. */
export function clickhouseLocalAvailable(): boolean {
  if (localAvailability !== undefined) return localAvailability;
  try {
    const res = spawnSync(clickhouseBin, ["local", "--query", "SELECT 1"], {
      encoding: "utf8",
    });
    localAvailability = res.status === 0;
  } catch {
    localAvailability = false;
  }
  return localAvailability;
}

type GoldenProbe = "format" | "local";

const GOLDEN_PROBES: Record<
  GoldenProbe,
  { label: string; available: () => boolean }
> = {
  format: {
    label: "`clickhouse format`",
    available: clickhouseFormatAvailable,
  },
  local: { label: "`clickhouse local`", available: clickhouseLocalAvailable },
};

type GoldenNeeds = GoldenProbe | "both";

/**
 * The probes in `needs` that fail here, as labels, and whether
 * `REQUIRE_CLICKHOUSE_BIN=1` forbids skipping the suites that need them.
 */
export function clickhouseProbeGate(needs: GoldenNeeds = "both"): {
  missing: string[];
  required: boolean;
} {
  const probes: GoldenProbe[] =
    needs === "both" ? ["format", "local"] : [needs];
  return {
    missing: probes
      .map((probe) => GOLDEN_PROBES[probe])
      .filter((probe) => !probe.available())
      .map((probe) => probe.label),
    required: process.env.REQUIRE_CLICKHOUSE_BIN === "1",
  };
}

type GoldenSuiteOptions = { needs: GoldenNeeds };

/**
 * `describe` for a golden or parity suite. `needs` names the probes the suite
 * runs (default `format`; `both` = format and local). When one fails, the
 * suite is skipped, or, with `REQUIRE_CLICKHOUSE_BIN=1`, its file fails at
 * collection with an error naming the probe. Each test starts with empty
 * {@link capturedQueries}.
 */
export function describeGolden(
  name: string,
  ...args: [fn: () => void] | [options: GoldenSuiteOptions, fn: () => void]
): void {
  const [{ needs }, fn] =
    args.length === 1 ? [{ needs: "format" as const }, args[0]] : args;
  const { missing, required } = clickhouseProbeGate(needs);

  if (missing.length > 0 && required) {
    throw new Error(
      `golden suite "${name}": ${missing.join(" and ")} unavailable (binary: ${clickhouseBin}), and REQUIRE_CLICKHOUSE_BIN=1 forbids skipping it.`,
    );
  }
  (missing.length > 0 ? describe.skip : describe)(name, () => {
    beforeEach(resetCaptures);
    fn();
  });
}

const NAMED_PARAM = /\{([A-Za-z_][A-Za-z0-9_]*)\s*:\s*([^}]+)\}/g;

function sqlLiteral(value: unknown, type: string): string {
  const t = type.trim();
  if (t.startsWith("Array")) {
    if (!Array.isArray(value)) {
      throw new TypeError(`Expected array bind for ${t}, got ${typeof value}`);
    }
    return `[${value.map((item) => sqlLiteral(item, "String")).join(", ")}]`;
  }
  if (t.startsWith("DateTime")) {
    const iso =
      value instanceof Date
        ? value.toISOString().replace("T", " ").replace("Z", "")
        : String(value);
    return `'${iso}'`;
  }
  if (typeof value === "number" || typeof value === "bigint") {
    return String(value);
  }
  if (typeof value === "boolean") return value ? "1" : "0";
  const escaped = String(value).replace(/\\/g, "\\\\").replace(/'/g, "\\'");
  return `'${escaped}'`;
}

/** Replace `{name:Type}` placeholders with ClickHouse literals for local exec. */
export function substituteNamedParams(
  sql: string,
  params: Record<string, unknown>,
): string {
  return sql.replace(NAMED_PARAM, (_match, name: string, type: string) => {
    if (!(name in params)) {
      throw new Error(`Missing bind '${name}' for local execution`);
    }
    return sqlLiteral(params[name], type);
  });
}

/**
 * Run SQL through `clickhouse local` (no server). Throws on a non-zero status
 * so an analyzer/parse error fails the test instead of comparing stdout.
 */
export function executeClickhouseLocal(sql: string): string {
  const res = spawnSync(clickhouseBin, ["local", "--query", sql], {
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024,
  });
  if (res.error) throw res.error;
  if (res.status !== 0) {
    throw new Error(
      `clickhouse local failed (status ${res.status}): ${res.stderr?.trim()}\n--- SQL ---\n${sql}`,
    );
  }
  return (res.stdout ?? "").trimEnd();
}

const PARAM_PLACEHOLDER = /\{\s*([A-Za-z_][A-Za-z0-9_]*)\s*:/g;

/**
 * Rewrite ClickHouse `{name:Type}` placeholders to positional tokens
 * (`param1`, `param2`, …) in first-occurrence order, remapping the params map
 * to match. Defeats random-suffixed param names so equivalent queries compare
 * equal. Params never referenced in the SQL are dropped — they bind nothing.
 */
export function normalizeParams(
  sql: string,
  params?: Record<string, unknown>,
): { sql: string; params: Record<string, unknown> } {
  const mapping = new Map<string, string>();
  const normalizedSql = sql.replace(
    PARAM_PLACEHOLDER,
    (_match, name: string) => {
      if (!mapping.has(name)) mapping.set(name, `param${mapping.size + 1}`);
      return `{${mapping.get(name)}:`;
    },
  );

  const normalizedParams: Record<string, unknown> = {};
  if (params) {
    for (const [key, token] of mapping) {
      if (key in params) normalizedParams[token] = params[key];
    }
  }
  return { sql: normalizedSql, params: normalizedParams };
}

// `clickhouse format` lays queries out clause by clause but never breaks inside a
// single expression, so a deeply-nested facet expression lands as one 500+ char
// line that is unreadable in a snapshot diff. Wrap those — and only those — at
// top-level argument boundaries of the first function/array group on the line.
const MAX_SQL_LINE = 120;
const WRAP_INDENT = "    ";

// Lines the formatter opens with a clause keyword are its layout, not an
// expression — breaking them on their first paren mangles `WHERE (a) AND (b)`.
// Leave those alone; only reflow the nested-expression lines.
const CLAUSE_KEYWORD =
  /^(WITH|SELECT|FROM|PREWHERE|WHERE|GROUP|ORDER|HAVING|LIMIT|UNION|SAMPLE|SETTINGS|JOIN|LEFT|RIGHT|INNER|FULL|CROSS|ON|AND|OR)\b/i;

/**
 * Pretty-print any expression line longer than {@link MAX_SQL_LINE} by
 * recursively breaking the first `(...)`/`[...]` group across lines, one
 * top-level argument per line. Shorter lines, and clause-level layout
 * `clickhouse format` already produces, are returned untouched — so this only
 * reflows the giant nested facet expressions. Deterministic and
 * CH-version-independent (pure string work).
 */
function wrapLongSql(sql: string): string {
  return sql
    .split("\n")
    .map((line) => {
      if (line.length <= MAX_SQL_LINE) return line;
      const indent = /^\s*/.exec(line)?.[0] ?? "";
      const body = line.slice(indent.length);
      if (CLAUSE_KEYWORD.test(body)) return line;
      return formatSqlExpr(body, indent);
    })
    .join("\n");
}

/** First top-level `(...)`/`[...]` group on `expr`, split into its args. */
function firstGroup(expr: string): {
  head: string;
  open: string;
  close: string;
  args: string[];
  tail: string;
} | null {
  let inStr = false;
  let open = -1;
  for (let i = 0; i < expr.length; i++) {
    const c = expr[i];
    if (inStr) {
      if (c === "\\") i++;
      else if (c === "'") inStr = false;
      continue;
    }
    if (c === "'") inStr = true;
    else if (c === "(" || c === "[") {
      open = i;
      break;
    }
  }
  if (open === -1) return null;

  const args: string[] = [];
  let depth = 0;
  let argStart = open + 1;
  inStr = false;
  for (let i = open; i < expr.length; i++) {
    const c = expr[i];
    if (inStr) {
      if (c === "\\") i++;
      else if (c === "'") inStr = false;
      continue;
    }
    if (c === "'") inStr = true;
    else if (c === "(" || c === "[") depth++;
    else if (c === ")" || c === "]") {
      depth--;
      if (depth === 0) {
        args.push(expr.slice(argStart, i));
        return {
          head: expr.slice(0, open),
          open: expr[open],
          close: c,
          args,
          tail: expr.slice(i + 1),
        };
      }
    } else if (c === "," && depth === 1) {
      args.push(expr.slice(argStart, i));
      argStart = i + 1;
    }
  }
  return null;
}

function formatSqlExpr(expr: string, indent: string): string {
  if (indent.length + expr.length <= MAX_SQL_LINE) return indent + expr;
  const group = firstGroup(expr);
  if (!group || group.args.every((a) => a.trim() === "")) return indent + expr;
  const childIndent = indent + WRAP_INDENT;
  const lines = [indent + group.head + group.open];
  group.args.forEach((arg, i) => {
    const last = i === group.args.length - 1;
    lines.push(formatSqlExpr(arg.trim(), childIndent) + (last ? "" : ","));
  });
  lines.push(indent + group.close + group.tail);
  return lines.join("\n");
}

function routeOf(tags: unknown): string {
  if (tags && typeof tags === "object" && "route" in tags) {
    const route = (tags as { route?: unknown }).route;
    if (typeof route === "string" && route.trim()) return route.trim();
  }
  return "unknown";
}

/**
 * Normalize an ordered list of captured queries into golden entries. The order
 * is significant — one repository call may emit several queries (e.g.
 * environments emits its tracing read and its scores read), and their sequence
 * is part of the baseline.
 */
export function normalizeCapturedQueries(
  captured: readonly CapturedQuery[],
): GoldenQuery[] {
  return captured.map((c) => {
    const { sql, params } = normalizeParams(formatSql(c.query), c.params);
    return {
      fn: c.fn,
      route: routeOf(c.tags),
      sql: layoutSql(sql),
      params,
    };
  });
}

/** Line layout every golden snapshot shares, applied to formatted SQL. */
export function layoutSql(sql: string): string {
  return wrapLongSql(splitConditions(sql));
}

const CONDITION_CLAUSE = /^(\s*)(PREWHERE|WHERE|HAVING) (.*)$/;
const AND = " AND ";

/**
 * Put each top-level `AND` condition of a `WHERE`/`PREWHERE`/`HAVING` clause on
 * its own line, so a filter added or removed shows as a one-line diff:
 *
 *   WHERE (a = 1) AND (if(b AND c, 1, 0) = 1)
 *   →
 *   WHERE (a = 1)
 *       AND (if(b AND c, 1, 0) = 1)
 *
 * Splits only at the clause's own bracket depth, outside quotes. A conjunct
 * spanning lines (`AND (x IN (` … `))`) has its body indented under its `AND`,
 * and the conjuncts after its closing bracket are split too. `clickhouse
 * format` parenthesizes every operand of a mixed `AND`/`OR` and rewrites
 * `BETWEEN` and `CASE`, so a top-level `AND` is always a conjunct of the
 * clause's root.
 */
export function splitConditions(sql: string): string {
  const out: string[] = [];
  const open: OpenClause[] = [];
  let depth = 0;
  for (const line of sql.split("\n")) {
    while (open.length > 0 && depth <= open[open.length - 1].depth) open.pop();
    const shift = open.map((c) => c.shift).join("");
    const lineDepth = depth;
    depth = depthAfter(line, depth);

    const clause = splitClauseLine(line, lineDepth, shift);
    if (clause) {
      out.push(...clause.lines);
      if (depth > lineDepth) open.push(clause.open);
      continue;
    }

    const top = open.at(-1);
    const closing = top && splitClosingLine(line, lineDepth, shift, top);
    if (closing) {
      out.push(...closing);
      top.shift = WRAP_INDENT;
      continue;
    }

    out.push(shift + line);
  }
  return out.join("\n");
}

/** Split a `WHERE`/`PREWHERE`/`HAVING` line; null for any other line. */
function splitClauseLine(
  line: string,
  depth: number,
  shift: string,
): { lines: string[]; open: OpenClause } | null {
  const match = CONDITION_CLAUSE.exec(line);
  if (!match) return null;
  const [, indent, keyword, body] = match;
  const [first, ...rest] = splitTopLevelAnd(body);
  const open = {
    depth,
    indent: shift + indent,
    shift: rest.length > 0 ? WRAP_INDENT : "",
  };
  return {
    lines: [`${open.indent}${keyword} ${first}`, ...andLines(open, rest)],
    open,
  };
}

/**
 * Split the line that closes `clause`'s open conjunct and continues with more
 * conjuncts (`)) AND (b) AND (c`); null for any other line.
 */
function splitClosingLine(
  line: string,
  depth: number,
  shift: string,
  clause: OpenClause,
): string[] | null {
  const close = closeIndex(line, depth, clause.depth);
  if (close === -1 || !line.startsWith(AND, close)) return null;
  const conditions = splitTopLevelAnd(line.slice(close + AND.length));
  return [shift + line.slice(0, close), ...andLines(clause, conditions)];
}

function andLines(clause: OpenClause, conditions: string[]): string[] {
  return conditions.map((c) => `${clause.indent}${WRAP_INDENT}AND ${c}`);
}

/** `[index, char]` for every character of `text` outside quotes. */
function* unquoted(text: string): Generator<[number, string]> {
  let quote: string | null = null;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quote) {
      if (c === "\\") i++;
      else if (c === quote) quote = null;
    } else if (c === "'" || c === '"' || c === "`") quote = c;
    else yield [i, c];
  }
}

function bracketDelta(c: string): number {
  if (c === "(" || c === "[") return 1;
  if (c === ")" || c === "]") return -1;
  return 0;
}

function depthAfter(line: string, depth: number): number {
  for (const [, c] of unquoted(line)) depth += bracketDelta(c);
  return depth;
}

/** Index just past the bracket that first brings `line` back to `target`. */
function closeIndex(line: string, depth: number, target: number): number {
  for (const [i, c] of unquoted(line)) {
    depth += bracketDelta(c);
    if (depth === target) return i + 1;
  }
  return -1;
}

function splitTopLevelAnd(expr: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (const [i, c] of unquoted(expr)) {
    depth += bracketDelta(c);
    if (depth === 0 && expr.startsWith(AND, i)) {
      parts.push(expr.slice(start, i));
      start = i + AND.length;
    }
  }
  parts.push(expr.slice(start));
  return parts;
}

/**
 * A condition clause whose last conjunct is still open at the end of a line (a
 * multi-line subquery). Lives until a line starts back at `depth`.
 */
type OpenClause = {
  /** Bracket depth at the start of the clause line. */
  depth: number;
  /** Emitted indent of the clause line; continuation `AND`s go one level in. */
  indent: string;
  /** Extra indent for the subquery lines, so they sit inside their `AND`. */
  shift: string;
};
