// Search-bar query language: tolerant hand-rolled lexer + recursive-descent
// parser and the canonical serializer.
//
// Grammar (no time tokens — the table's date range picker owns time):
//   expr      := orExpr
//   orExpr    := andExpr (OR andExpr)*
//   andExpr   := unary ((AND)? unary)*            -- implicit AND on adjacency
//   unary     := NOT unary | '-'term | '(' expr ')' | term
//
// AND / OR / NOT match in any case. An `and` that is not the exact word
// `AND` stays in a phrase between plain words (`terms and conditions`,
// `Terms And Conditions`); it is an operator inside `key:(...)` and next to
// a field filter. Canonical text still writes the operators in uppercase.
//   term      := (target '.')? key ':' valueExpr | freeText
//   target    := quotedName | hostKeyword        -- registry capability only
//   valueExpr := ('>'|'<'|'>='|'<=') scalar | '=' scalar | globValue | '(' value (OR value)* ')'
//   globValue := value with optional leading/trailing '*' wildcards:
//                'v*' starts-with, '*v' ends-with, '*v*' contains, 'v' default
//
// The parser NEVER throws. It returns an AST (best-effort on broken input)
// plus diagnostics with source spans; severity 'error' blocks commit, the
// editor renders them as underlines. The parser accepts MORE than the flat
// Langfuse filter contract can represent (e.g. cross-field OR) — those forms
// are rejected with targeted messages in validate.ts, not here.

import { readTargetPrefix, serializeTarget } from "./targeting";
import type { ASTNode, CompareOp, FilterNode, Span, TextNode } from "./ast";
import {
  canonicalKey,
  EVENTS_FIELD_REGISTRY,
  operatorIssue,
  type FieldRegistry,
} from "./fields";
import {
  isNumericMetadataLiteral,
  metadataNumberLiteral,
} from "./number-literal";
import { NEEDS_QUOTES, quote, unquote } from "./quoting";

// Re-exported for back-compat: quoting primitives now live in the shared
// dependency-free `quoting.ts` (so `fields.ts` can use them too).
export type Diagnostic = {
  from: number;
  to: number;
  severity: "error" | "warning";
  message: string;
  code?: "unknown-field";
};

export type ParseResult = {
  ast: ASTNode | null;
  diagnostics: Diagnostic[];
  /** true when there are no error-severity diagnostics */
  valid: boolean;
};

// ---- lexer ----

export type LexToken =
  | { type: "lparen"; span: Span }
  | { type: "rparen"; span: Span }
  | { type: "term"; raw: string; span: Span };

type Token = LexToken;
export const MAX_QUERY_TOKENS = 1024;

/**
 * The raw token stream for `input` (diagnostics discarded). The composer's
 * segment projection consumes this so its token boundaries are the lexer's,
 * never a re-derivation.
 */
export function lexTokens(input: string): LexToken[] {
  const throwaway: Diagnostic[] = [];
  return lex(input, throwaway);
}

// \s covers Unicode space separators (NBSP & friends) — pastes from
// Slack/Notion routinely carry U+00A0, which must split tokens like ' '.
const WHITESPACE = /\s/;

function lex(input: string, diagnostics: Diagnostic[]): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  while (i < input.length) {
    const ch = input[i]!;
    if (WHITESPACE.test(ch)) {
      i++;
      continue;
    }
    if (ch === "(") {
      tokens.push({ type: "lparen", span: { from: i, to: i + 1 } });
      i++;
      continue;
    }
    if (ch === ")") {
      tokens.push({ type: "rparen", span: { from: i, to: i + 1 } });
      i++;
      continue;
    }
    // term: consume until whitespace/paren, but a double quote consumes
    // greedily through its closing quote (so key:"a b" stays one term).
    const start = i;
    while (i < input.length) {
      const c = input[i]!;
      if (WHITESPACE.test(c) || c === ")") break;
      if (c === "(") {
        if (i > start && input[i - 1] === ":") {
          const close = findClosingParen(input, i);
          if (close === -1) {
            diagnostics.push({
              from: i,
              to: input.length,
              severity: "error",
              message: 'Unclosed "("',
            });
            i = input.length;
            break;
          }
          i = close + 1;
          continue;
        }
        break;
      }
      if (c === '"') {
        const close = findClosingQuote(input, i);
        if (close === -1) {
          diagnostics.push({
            from: i,
            to: input.length,
            severity: "error",
            message: "Unclosed quote",
          });
          i = input.length;
          break;
        }
        i = close + 1;
        continue;
      }
      i++;
    }
    tokens.push({
      type: "term",
      raw: input.slice(start, i),
      span: { from: start, to: i },
    });
  }
  return tokens;
}

export function findClosingQuote(input: string, openIdx: number): number {
  for (let j = openIdx + 1; j < input.length; j++) {
    if (input[j] === "\\") {
      j++;
      continue;
    }
    if (input[j] === '"') return j;
  }
  return -1;
}

function findClosingParen(input: string, openIdx: number): number {
  let depth = 0;
  for (let j = openIdx; j < input.length; j++) {
    const c = input[j]!;
    if (c === '"') {
      const close = findClosingQuote(input, j);
      j = close === -1 ? input.length : close;
      continue;
    }
    if (c === "(") depth++;
    if (c === ")") {
      depth--;
      if (depth === 0) return j;
    }
  }
  return -1;
}

/** Split outside double quotes; returns segments with offsets into `s`. */
export function splitOutsideQuotes(
  s: string,
  sep: string,
): Array<{ text: string; offset: number }> {
  const out: Array<{ text: string; offset: number }> = [];
  let segStart = 0;
  let j = 0;
  while (j < s.length) {
    const c = s[j]!;
    if (c === '"') {
      const close = findClosingQuote(s, j);
      j = close === -1 ? s.length : close + 1;
      continue;
    }
    if (c === sep) {
      out.push({ text: s.slice(segStart, j), offset: segStart });
      segStart = j + 1;
    }
    j++;
  }
  out.push({ text: s.slice(segStart), offset: segStart });
  return out;
}

export function indexOfOutsideQuotes(s: string, ch: string): number {
  let j = 0;
  while (j < s.length) {
    const c = s[j]!;
    if (c === '"') {
      const close = findClosingQuote(s, j);
      j = close === -1 ? s.length : close + 1;
      continue;
    }
    if (c === ch) return j;
    j++;
  }
  return -1;
}

// ---- term classification ----

function booleanKeyword(raw: string): "and" | "or" | "not" | null {
  switch (raw.toLowerCase()) {
    case "and":
      return "and";
    case "or":
      return "or";
    case "not":
      return "not";
    default:
      return null;
  }
}

function isStructuredFilterTerm(raw: string): boolean {
  const body = raw.startsWith("-") ? raw.slice(1) : raw;
  return indexOfOutsideQuotes(body, ":") !== -1;
}

/**
 * True when this neighbor means a non-uppercase `and` is joining filters
 * rather than sitting inside a phrase. A parenthesis, a `field:value` term,
 * or another operator (`or` / `not` / exact `AND`) counts; a plain word does
 * not.
 */
function andJoinsFilters(token: LexToken | null): boolean {
  if (token === null) return false;
  if (token.type !== "term") return true;
  if (isStructuredFilterTerm(token.raw)) return true;
  const word = booleanKeyword(token.raw);
  if (word === "or" || word === "not") return true;
  return word === "and" && token.raw === "AND";
}

/**
 * `and` / `or` / `not` in any case, except an `and` that is not the exact
 * word `AND` and sits between plain words. That word is part of the phrase
 * (`terms and conditions`, `Terms And Conditions`) and must not be dropped.
 * Exact `AND` stays an operator. Inside `key:(...)` the caller uses
 * {@link groupedValueSeparator} instead, where `and` is always a separator.
 */
export function isBooleanOperatorToken(
  raw: string,
  neighbors: { prev: LexToken | null; next: LexToken | null },
): "and" | "or" | "not" | null {
  const word = booleanKeyword(raw);
  if (word === null) return null;
  if (word !== "and" || raw === "AND") return word;
  if (!andJoinsFilters(neighbors.prev) && !andJoinsFilters(neighbors.next)) {
    return null;
  }
  return word;
}

export function groupedValueSeparator(raw: string): "or" | "and" | null {
  const word = booleanKeyword(raw);
  return word === "or" || word === "and" ? word : null;
}

// Operator prefixes between ':' and the value. Longest first so '>=' wins
// over '>'. Text-match ops (~/^/$) are NOT prefixes — they are positional `*`
// globs handled by parseGlob below. The grouped/list default is separate.
const OPERATOR_PREFIXES: Array<{ prefix: string; op: CompareOp }> = [
  { prefix: ">=", op: ">=" },
  { prefix: "<=", op: "<=" },
  { prefix: ">", op: ">" },
  { prefix: "<", op: "<" },
  { prefix: "=", op: "exact" },
];

// Positional `*` glob on a single (un-grouped) value → a text-match op.
// `v*` starts-with, `*v` ends-with, `*v*` contains. The `*`s are recognized
// only as the first/last char of the raw segment (a quoted value's edges are
// `"`, and stars inside quotes are literal), so `"a*b"` and `a*b` stay literal.
// Returns null when there is no anchoring star or no value survives stripping.
export function parseGlob(
  rawSegment: string,
): { op: CompareOp; core: string } | null {
  const leading = rawSegment.startsWith("*");
  const trailing = rawSegment.endsWith("*") && rawSegment.length > 1;
  if (!leading && !trailing) return null;
  let core = rawSegment;
  if (leading) core = core.slice(1);
  if (trailing) core = core.slice(0, -1);
  if (core.length === 0) return null; // lone `*` / `**` → treat as literal
  let op: CompareOp;
  if (leading && trailing) {
    op = "~";
  } else if (trailing) {
    op = "^";
  } else {
    op = "$";
  }
  return { op, core };
}

// A leading "!" would otherwise look like negation. Say so, instead of
// parsing it as an unknown field. Quote a word (`"or"`) to search for it.
function reservedTokenIssue(raw: string): string | null {
  if (raw.startsWith("!")) {
    return '"!" is not supported yet — use -field:value to exclude (e.g. -env:dev)';
  }
  return null;
}

function parseTermNode(
  raw: string,
  span: Span,
  diagnostics: Diagnostic[],
  registry: FieldRegistry,
): FilterNode | TextNode {
  const prefix = readTargetPrefix(raw, registry);
  if (!prefix) return parseUnscopedTermNode(raw, span, diagnostics, registry);
  const fieldRaw = raw.slice(prefix.length);
  const fieldSpan = { from: span.from + prefix.length, to: span.to };
  const node = parseUnscopedTermNode(
    fieldRaw,
    fieldSpan,
    diagnostics,
    registry,
  );
  if (node.kind !== "filter") {
    diagnostics.push({
      ...span,
      severity: "error",
      message: "Incomplete targeted filter — choose a field and value",
    });
    return {
      kind: "filter",
      key: fieldRaw,
      rawKey: fieldRaw,
      values: [],
      op: "=",
      target: {
        ...prefix.target,
        span: { from: span.from, to: fieldSpan.from },
      },
      span,
    };
  }
  return {
    ...node,
    target: { ...prefix.target, span: { from: span.from, to: fieldSpan.from } },
    span,
  };
}

function parseUnscopedTermNode(
  raw: string,
  span: Span,
  diagnostics: Diagnostic[],
  registry: FieldRegistry,
): FilterNode | TextNode {
  const reserved = reservedTokenIssue(raw);
  if (reserved !== null) {
    diagnostics.push({
      from: span.from,
      to: span.to,
      severity: "error",
      message: reserved,
    });
    const { value, quoted } = unquote(raw);
    return { kind: "text", value, quoted, span };
  }

  const colon = indexOfOutsideQuotes(raw, ":");
  if (colon === -1) {
    const { value, quoted } = unquote(raw);
    return { kind: "text", value, quoted, span };
  }

  const keyRaw = raw.slice(0, colon);
  const valueRaw = raw.slice(colon + 1);
  const ref = keyRaw.length === 0 ? null : registry.resolveField(keyRaw);

  if (ref === null) {
    diagnostics.push({
      from: span.from,
      to: span.from + Math.max(colon, 1),
      severity: "error",
      message: `Unknown field "${keyRaw}"`,
      code: "unknown-field",
    });
  }
  // A dot-path key segment with grammar chars (`scores."Rouge Score"`,
  // `metadata."my key"`) is allowed: resolveField unquotes it, and the
  // serializer/reverse adapter re-quote it — so it round-trips instead of being
  // rejected. Plain field keys never need quoting; a quoted unknown key falls
  // out as "Unknown field" above.

  const key = ref === null ? keyRaw : canonicalKey(ref);
  // Quotes on a metadata equality value pick text over number matching, on
  // views that compare metadata numbers, and only for a value that would
  // otherwise read as a number (`:="2"`); everywhere else they only delimit.
  const quotesMatter = (quoted: boolean, value: string | undefined) =>
    quoted && value !== undefined && isNumericMetadataLiteral(ref, value);

  // Op×field validity comes from the shared table so parser, validator, and
  // adapter agree (fields.operatorIssue).
  const pushOpIssue = (op: CompareOp, valueOp: "or" | "and" = "or") => {
    if (ref === null) return;
    const issue = operatorIssue(ref, op, valueOp);
    if (issue !== null) {
      diagnostics.push({
        from: span.from,
        to: span.to,
        severity: "error",
        message: issue,
      });
    }
  };

  if (valueRaw.length === 0) {
    diagnostics.push({
      from: span.from,
      to: span.to,
      severity: "error",
      message: `Missing value after "${keyRaw}:"`,
    });
    return { kind: "filter", key, rawKey: keyRaw, op: "=", values: [], span };
  }

  if (valueRaw.startsWith("(")) {
    const group = parseGroupedValues(
      valueRaw,
      span.from + colon + 1,
      diagnostics,
    );
    if (!valueRaw.endsWith(")")) {
      diagnostics.push({
        from: span.from + colon + 1,
        to: span.to,
        severity: "error",
        message: 'Unclosed "("',
      });
    }
    if (group.values.length === 0) {
      diagnostics.push({
        from: span.from,
        to: span.to,
        severity: "error",
        message: `Missing grouped value after "${keyRaw}:("`,
      });
    }
    // A single grouped metadata value (`metadata.k:(2)`) is the same strict
    // equality as `metadata.k:=2`, so it parses and serializes as one.
    if (
      ref?.type === "metadata" &&
      group.values.length === 1 &&
      group.valueOp === "or"
    ) {
      pushOpIssue("exact");
      return {
        kind: "filter",
        key,
        rawKey: keyRaw,
        op: "exact",
        values: group.values,
        ...(quotesMatter(group.quoted, group.values[0])
          ? { quoted: true }
          : {}),
        span,
      };
    }
    pushOpIssue("=", group.valueOp);
    return {
      kind: "filter",
      key,
      rawKey: keyRaw,
      op: "=",
      values: group.values,
      valueOp: group.valueOp,
      span,
    };
  }

  for (const { prefix, op } of OPERATOR_PREFIXES) {
    if (valueRaw.startsWith(prefix)) {
      const scalarRaw = valueRaw.slice(prefix.length);
      const { value, quoted } = unquote(scalarRaw);
      // A quoted empty string (`:=""`) is an intentional empty value (same as
      // the comma-list branch below); only a bare empty is an error. This keeps
      // `metadata.foo:=""` — what the reverse adapter emits for an empty
      // stringObject filter — round-tripping instead of landing red.
      if (value.length === 0 && !quoted) {
        diagnostics.push({
          from: span.from,
          to: span.to,
          severity: "error",
          message: `Missing value after "${keyRaw}:${prefix}"`,
        });
      }
      pushOpIssue(op);
      return {
        kind: "filter",
        key,
        rawKey: keyRaw,
        op,
        values: value.length > 0 || quoted ? [value] : [],
        ...(op === "exact" && quotesMatter(quoted, value) ? { quoted } : {}),
        span,
      };
    }
  }

  const segments = splitOutsideQuotes(valueRaw, ",");

  // A single un-grouped value can carry positional `*` glob wildcards.
  if (segments.length === 1) {
    const glob = parseGlob(segments[0]!.text);
    if (glob !== null) {
      const { value, quoted } = unquote(glob.core);
      // A quoted empty value (`input:*""*`) is intentional — same carve-out as
      // the OPERATOR_PREFIXES and comma-list branches; it's what the reverse
      // adapter emits for an empty contains/starts/ends filter, so it must
      // round-trip rather than land red.
      if (value.length === 0 && !quoted) {
        diagnostics.push({
          from: span.from,
          to: span.to,
          severity: "error",
          message: `Missing value in "${keyRaw}:${segments[0]!.text}"`,
        });
      }
      pushOpIssue(glob.op);
      return {
        kind: "filter",
        key,
        rawKey: keyRaw,
        op: glob.op,
        values: value.length > 0 || quoted ? [value] : [],
        span,
      };
    }
  }

  const values: string[] = [];
  let anyQuoted = false;
  for (const seg of segments) {
    const { value, quoted } = unquote(seg.text);
    // A quoted empty string ("") is an intentional empty value (e.g. a filter
    // for an empty trace name); only a bare empty segment is an error.
    if (value.length === 0 && !quoted) {
      diagnostics.push({
        from: span.from,
        to: span.to,
        severity: "error",
        message: "Empty value in comma list",
      });
      continue;
    }
    if (quoted) anyQuoted = true;
    values.push(value);
  }
  // Metadata has no contains default: a single bare value is the same strict
  // equality as `:=`, so it parses (and serializes) as `metadata.k:=v`.
  const metadataEquality =
    ref?.type === "metadata" && segments.length === 1 && values.length === 1;
  const op: CompareOp = metadataEquality ? "exact" : "=";
  pushOpIssue(op);
  return {
    kind: "filter",
    key,
    rawKey: keyRaw,
    op,
    values,
    ...(metadataEquality && quotesMatter(anyQuoted, values[0])
      ? { quoted: true }
      : {}),
    span,
  };
}

/**
 * The values of a `key:(a OR b)` group, how they combine, and whether any was
 * quoted. Malformed groups (nested parens, commas, a dangling or missing
 * separator) push a diagnostic and keep the values they could read.
 */
function parseGroupedValues(
  raw: string,
  offset: number,
  diagnostics: Diagnostic[],
): { values: string[]; valueOp: "or" | "and"; quoted: boolean } {
  const innerEnd = raw.endsWith(")") ? raw.length - 1 : raw.length;
  const inner = raw.slice(1, innerEnd);
  const localDiagnostics: Diagnostic[] = [];
  const tokens = lex(inner, localDiagnostics);
  for (const d of localDiagnostics) {
    diagnostics.push({
      ...d,
      from: d.from + offset + 1,
      to: d.to + offset + 1,
    });
  }

  const values: string[] = [];
  let anyQuoted = false;
  let valueOp: "or" | "and" = "or";
  let sawSeparator: "or" | "and" | null = null;
  let expectValue = true;
  let lastSeparator: { span: Span; raw: string } | null = null;

  for (const token of tokens) {
    const span = {
      from: token.span.from + offset + 1,
      to: token.span.to + offset + 1,
    };
    if (token.type !== "term") {
      diagnostics.push({
        from: span.from,
        to: span.to,
        severity: "error",
        message: "Nested groups are not supported inside grouped values",
      });
      continue;
    }

    const separator = groupedValueSeparator(token.raw);
    if (separator !== null) {
      if (expectValue) {
        diagnostics.push({
          from: span.from,
          to: span.to,
          severity: "error",
          message: `${token.raw} is missing a left-hand value`,
        });
      }
      if (sawSeparator !== null && sawSeparator !== separator) {
        diagnostics.push({
          from: span.from,
          to: span.to,
          severity: "error",
          message: "Cannot mix AND and OR inside one value group",
        });
      }
      sawSeparator = separator;
      valueOp = separator;
      expectValue = true;
      lastSeparator = { span, raw: token.raw };
      continue;
    }

    if (!expectValue) {
      diagnostics.push({
        from: span.from,
        to: span.to,
        severity: "error",
        message: "Expected OR (any of) or AND (all of) between grouped values",
      });
    }

    const { value, quoted } = unquote(token.raw);
    // A quoted empty string ("") is an intentional empty value; only a bare
    // empty token is an error.
    if (value.length === 0 && !quoted) {
      diagnostics.push({
        from: span.from,
        to: span.to,
        severity: "error",
        message: "Empty grouped value",
      });
    } else {
      // A bare comma inside a group (`tags:(a,b)`) lexes as one token, so it
      // would otherwise become the literal value "a,b" with no diagnostic.
      // Grouped values separate with OR/AND — flag a comma, but still push
      // the value so parseTermNode doesn't stack a misleading "missing grouped
      // value" on top of the comma error.
      if (indexOfOutsideQuotes(token.raw, ",") !== -1) {
        diagnostics.push({
          from: span.from,
          to: span.to,
          severity: "error",
          message: "Separate grouped values with OR or AND, not commas",
        });
      }
      if (quoted) anyQuoted = true;
      values.push(value);
    }
    expectValue = false;
    lastSeparator = null;
  }

  // Only a TRAILING separator after a real value (`level:(a OR)`) dangles. A
  // lone separator (`level:(OR)`) already got the missing-left-hand diagnostic
  // at the same span, so gating on values.length avoids doubling it — mirrors
  // the parseAnd dangling-AND fix.
  if (lastSeparator !== null && values.length > 0) {
    diagnostics.push({
      from: lastSeparator.span.from,
      to: lastSeparator.span.to,
      severity: "error",
      message: `Dangling ${lastSeparator.raw} — expected a grouped value after it`,
    });
  }

  return { values, valueOp, quoted: anyQuoted };
}

// ---- parser ----

const MAX_NESTING_DEPTH = 128;

export function parse(
  input: string,
  registry: FieldRegistry = EVENTS_FIELD_REGISTRY,
): ParseResult {
  const diagnostics: Diagnostic[] = [];
  const tokens = lex(input, diagnostics);
  if (tokens.length > MAX_QUERY_TOKENS)
    return {
      ast: null,
      valid: false,
      diagnostics: [
        {
          from: 0,
          to: input.length,
          severity: "error",
          message: `Query has too many terms (max ${MAX_QUERY_TOKENS})`,
        },
      ],
    };
  let pos = 0;
  let nestingError: Diagnostic | undefined;

  const peek = (): Token | null => tokens[pos] ?? null;
  const next = (): Token | null => tokens[pos++] ?? null;
  const keywordAt = (index: number): "and" | "or" | "not" | null => {
    const token = tokens[index];
    if (token?.type !== "term") return null;
    return isBooleanOperatorToken(token.raw, {
      prev: tokens[index - 1] ?? null,
      next: tokens[index + 1] ?? null,
    });
  };

  function parseOr(depth = 0): ASTNode | null {
    let left = parseAnd(depth);
    while (true) {
      const t = peek();
      if (keywordAt(pos) === "or" && t !== null) {
        next();
        const right = parseAnd(depth);
        if (right === null) {
          diagnostics.push({
            from: t.span.from,
            to: t.span.to,
            severity: "error",
            message: "Dangling OR — expected an expression after it",
          });
          return left;
        }
        if (left === null) {
          diagnostics.push({
            from: t.span.from,
            to: t.span.to,
            severity: "error",
            message: "OR is missing a left-hand expression",
          });
          left = right;
          continue;
        }
        if (left.kind === "or") {
          left.children.push(right);
        } else {
          left = { kind: "or", children: [left, right] };
        }
        continue;
      }
      return left;
    }
  }

  function parseAnd(depth: number): ASTNode | null {
    const children: ASTNode[] = [];
    while (true) {
      const t = peek();
      if (t === null || t.type === "rparen") break;
      if (t.type === "term") {
        const kw = keywordAt(pos);
        if (kw === "or") break;
        if (kw === "and") {
          next();
          if (children.length === 0) {
            // Leading AND has nothing to join — mirror parseOr instead of
            // silently swallowing it (the "no silent drops/rewrites" contract).
            diagnostics.push({
              from: t.span.from,
              to: t.span.to,
              severity: "error",
              message: "AND is missing a left-hand expression",
            });
          }
          const upcoming = peek();
          const ends =
            upcoming === null ||
            upcoming.type === "rparen" ||
            keywordAt(pos) === "or";
          // Only the "missing left-hand" message fires for a bare `AND`; the
          // dangling-AND message is for an AND that HAD a left operand but no
          // right, so gate it on children so one typo gets one diagnostic.
          if (ends && children.length > 0) {
            diagnostics.push({
              from: t.span.from,
              to: t.span.to,
              severity: "error",
              message: "Dangling AND — expected an expression after it",
            });
          }
          continue;
        }
      }
      const node = parseUnary(depth);
      const suffix = peek();
      if (
        registry.targeting &&
        suffix?.type === "term" &&
        suffix.raw.startsWith("@")
      ) {
        let filter: FilterNode | null = null;
        if (node?.kind === "filter") {
          filter = node;
        } else if (node?.kind === "not" && node.child.kind === "filter") {
          filter = node.child;
        }

        if (filter && !node?.parenSpan && !filter.parenSpan) {
          next();
          if (filter.target) {
            diagnostics.push({
              ...suffix.span,
              severity: "error",
              message: "A filter can only have one experiment target",
            });
          }
          const raw = suffix.raw.slice(1);
          const decoded = unquote(raw);
          filter.target = {
            kind: decoded.quoted ? "name" : "keyword",
            value: decoded.value,
            span: suffix.span,
          };
          if (!decoded.value)
            diagnostics.push({
              ...suffix.span,
              severity: "error",
              message: "Missing target after @",
            });
          if (filter.span) filter.span.to = suffix.span.to;
          if (node?.kind === "not" && node.span) node.span.to = suffix.span.to;
        }
      }
      if (node !== null) children.push(node);
    }
    if (children.length === 0) return null;
    if (children.length === 1) return children[0]!;
    return { kind: "and", children };
  }

  function parseUnary(depth: number): ASTNode | null {
    const t = peek();
    if (t === null) return null;
    if (depth > MAX_NESTING_DEPTH) {
      nestingError = {
        ...t.span,
        severity: "error",
        message: `Query nesting is too deep (max ${MAX_NESTING_DEPTH} levels)`,
      };
      pos = tokens.length;
      return null;
    }

    if (t.type === "rparen") {
      next();
      diagnostics.push({
        from: t.span.from,
        to: t.span.to,
        severity: "error",
        message: 'Unmatched ")"',
      });
      return null;
    }

    if (t.type === "lparen") {
      next();
      const inner = parseOr(depth + 1);
      const close = peek();
      let closedTo: number | null = null;
      if (close?.type === "rparen") {
        next();
        closedTo = close.span.to;
      } else {
        diagnostics.push({
          from: t.span.from,
          to: t.span.to,
          severity: "error",
          message: 'Unclosed "("',
        });
      }
      if (inner === null) {
        diagnostics.push({
          from: t.span.from,
          to: t.span.to,
          severity: "error",
          message: 'Empty group "()"',
        });
      }
      // Remember the paren extent so structured edits can remove the wrapping
      // parens together with their sole content ("(env:dev)" → "" not "()").
      if (inner !== null && closedTo !== null) {
        inner.parenSpan = { from: t.span.from, to: closedTo };
      }
      return inner;
    }

    // term
    if (keywordAt(pos) === "not") {
      next();
      const child = parseUnary(depth + 1);
      if (child === null) {
        diagnostics.push({
          from: t.span.from,
          to: t.span.to,
          severity: "error",
          message: "Dangling NOT — expected an expression after it",
        });
        return null;
      }
      return {
        kind: "not",
        child,
        span: { from: t.span.from, to: nodeEnd(child) ?? t.span.to },
      };
    }

    next();
    if (t.raw === "-") {
      // A bare "-" is not a negation operator — the dash form must be glued to
      // its filter ("-env:dev"). Standalone (e.g. "-(env:dev)" or the typo
      // "- env:dev") it would otherwise lower to a meaningless free-text term
      // while the following group/filter stays positive, silently inverting
      // the user's intent. Reject it with the same message as "-freetext".
      diagnostics.push({
        from: t.span.from,
        to: t.span.to,
        severity: "error",
        message: "Negation (-) only applies to field filters, e.g. -env:dev",
      });
      return parseTermNode(t.raw, t.span, diagnostics, registry);
    }
    if (t.raw.startsWith("-") && t.raw.length > 1) {
      const inner = parseTermNode(
        t.raw.slice(1),
        { from: t.span.from + 1, to: t.span.to },
        diagnostics,
        registry,
      );
      if (inner.kind === "text") {
        // "-foo" as free text would be a negated search term; not supported.
        diagnostics.push({
          from: t.span.from,
          to: t.span.to,
          severity: "error",
          message: "Negation (-) only applies to field filters, e.g. -env:dev",
        });
        return inner;
      }
      return { kind: "not", child: inner, span: t.span };
    }
    return parseTermNode(t.raw, t.span, diagnostics, registry);
  }

  let ast = parseOr();
  // Top-level recovery: unmatched ")" (parseAnd stops at rparen). Report it,
  // skip it, and AND-merge whatever parses after.
  let leftover: Token | null;
  while ((leftover = peek()) !== null) {
    next();
    diagnostics.push({
      from: leftover.span.from,
      to: leftover.span.to,
      severity: "error",
      message:
        leftover.type === "rparen" ? 'Unmatched ")"' : "Unexpected input",
    });
    const more = parseOr();
    if (more !== null) {
      if (ast === null) ast = more;
      else if (ast.kind === "and") ast.children.push(more);
      else ast = { kind: "and", children: [ast, more] };
    }
  }

  if (nestingError !== undefined)
    return { ast: null, diagnostics: [nestingError], valid: false };

  // Tolerant recovery can flag the same span from more than one path (e.g. an
  // unclosed "(" caught by both the lexer and parseTermNode). Drop exact
  // duplicates so the composer doesn't render the same message twice.
  const deduped = dedupeDiagnostics(diagnostics);
  return {
    ast,
    diagnostics: deduped,
    valid: !deduped.some((d) => d.severity === "error"),
  };
}

function dedupeDiagnostics(diagnostics: Diagnostic[]): Diagnostic[] {
  const seen = new Set<string>();
  return diagnostics.filter((d) => {
    const key = `${d.from}:${d.to}:${d.severity}:${d.message}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function nodeEnd(node: ASTNode): number | null {
  if (node.kind === "filter" || node.kind === "text" || node.kind === "not") {
    return node.span?.to ?? null;
  }
  const last = node.children[node.children.length - 1];
  return last ? nodeEnd(last) : null;
}

/**
 * The whitespace/paren-delimited term containing `pos` (quote-aware: quoted
 * spans with spaces stay one term). Null when the position sits in whitespace
 * or on a paren. Used by the editor's completion source so token boundaries
 * agree with the lexer instead of re-deriving them quote-blind.
 */
export function termAt(
  input: string,
  pos: number,
): { raw: string; from: number; to: number } | null {
  const throwaway: Diagnostic[] = [];
  for (const token of lex(input, throwaway)) {
    if (token.type !== "term") continue;
    if (pos >= token.span.from && pos <= token.span.to) {
      return { raw: token.raw, from: token.span.from, to: token.span.to };
    }
  }
  return null;
}

// ---- serializer ----

// A value/term that STARTS with an operator prefix would otherwise be reparsed
// as that operator (`name:>5` → comparison, `name:=x` → exact), and a leading
// `-` would be read as negation when the term is free text (`-foo`). Only the
// leading position matters — mid-value `-`/`>` (e.g. "gpt-4-turbo") is fine and
// must NOT force quoting. ( `-` is placed first in the class so it is a
// literal, not a range.)
const LEADING_OPERATOR = /^[-=><]/;
// A literal value whose first OR last char is `*` would otherwise be read as a
// glob anchor (`*v`/`v*`), so it must be quoted to stay literal.
const STAR_ANCHOR = /^\*|\*$/;

// A bare free-text term that would lex as an operator, or a value that would
// lex as a group separator (`name:(a OR and)`), must round-trip quoted. A
// leading "!" is reserved and is not covered by LEADING_OPERATOR. Lowercase
// `and` inside a phrase is emitted unquoted by the AND serializer.
const RESERVED_BARE_TOKEN = /^(?:and|or|not)$/i;

export function serializeValue(value: string): string {
  if (
    value.length === 0 ||
    NEEDS_QUOTES.test(value) ||
    LEADING_OPERATOR.test(value) ||
    STAR_ANCHOR.test(value) ||
    value.startsWith("!") ||
    RESERVED_BARE_TOKEN.test(value)
  ) {
    return quote(value);
  }
  return value;
}

// Inverse of OPERATOR_PREFIXES: prefix-style AST op -> typed prefix. The glob
// ops (~/^/$) are NOT prefixes — they wrap the value (see serializeFilter).
const OP_SYMBOL: Partial<Record<CompareOp, string>> = {
  "=": "",
  exact: "=",
  ">": ">",
  "<": "<",
  ">=": ">=",
  "<=": "<=",
};

function serializeFilter(node: FilterNode): string {
  const text = serializeBareFilter(node);
  return node.target ? `${serializeTarget(node.target)}${text}` : text;
}

/**
 * A filter without its target prefix: a grouped list `key:(a OR b)`, a glob
 * `key:*v*`, a single value after its operator prefix `key:>=v`, or a bare
 * comma list `key:a,b`.
 */
function serializeBareFilter(node: FilterNode): string {
  // Prefer the user's typed key (alias/casing) — surgery fallbacks shouldn't
  // canonicalize untouched filters.
  const key = node.rawKey ?? node.key;
  if (node.op === "=" && node.values.length > 1) {
    const joiner = node.valueOp === "and" ? " AND " : " OR ";
    return `${key}:(${node.values.map(serializeValue).join(joiner)})`;
  }
  // Text-match ops render as positional `*` globs around the value.
  if (node.op === "~" || node.op === "^" || node.op === "$") {
    const v = serializeValue(node.values[0] ?? "");
    const wrapped = (() => {
      if (node.op === "~") {
        return `*${v}*`;
      }
      if (node.op === "^") {
        return `${v}*`;
      }
      return `*${v}`;
    })();
    return `${key}:${wrapped}`;
  }
  const prefix = OP_SYMBOL[node.op] ?? "";
  const [only, ...rest] = node.values;
  if (prefix !== "" && only !== undefined && rest.length === 0) {
    return `${key}:${prefix}${serializeOperand(only, node.quoted === true)}`;
  }
  return `${key}:${prefix}${node.values.map(serializeValue).join(",")}`;
}

/**
 * A single value after an operator prefix (`:=`, `:>`, …), for any field.
 * Quoted stays quoted (`metadata.k:="2"` matches text); an unquoted number
 * literal stays bare, `-` included.
 */
export function serializeOperand(value: string, quoted: boolean): string {
  return quoted ? quote(value) : serializeMetadataValue(value);
}

/**
 * A metadata value after `key:` or an operator prefix. A number literal stays
 * bare even with a leading `-`: the colon or prefix already ends the operator,
 * and quoting `-1` would turn a numeric metadata equality into a text one.
 */
function serializeMetadataValue(value: string): string {
  return metadataNumberLiteral(value) !== null ? value : serializeValue(value);
}

function sameFieldOrGroup(node: ASTNode): FilterNode[] | null {
  if (node.kind !== "or") return null;
  const filters = node.children.filter(
    (c): c is FilterNode => c.kind === "filter" && !c.target,
  );
  if (filters.length !== node.children.length || filters.length < 2)
    return null;
  const first = filters[0]!;
  if (first.op !== "=" || first.values.length !== 1) return null;
  for (const f of filters) {
    if (f.key !== first.key || f.op !== "=" || f.values.length !== 1)
      return null;
  }
  return filters;
}

function serializeSameFieldOr(filters: FilterNode[], negated = false): string {
  const first = filters[0]!;
  const key = first.rawKey ?? first.key;
  const values = filters.flatMap((f) => f.values);
  return `${negated ? "-" : ""}${key}:(${values.map(serializeValue).join(" OR ")})`;
}

/**
 * Canonical text for an AST. Precedence-aware: AND children join with a space
 * (implicit AND), OR joins with " OR ", OR children inside AND get parens,
 * NOT serializes as "-" before a filter and "NOT (...)" before a group.
 */
// Serialize a free-text node. A STANDALONE word that resolves to a field name
// is treated as an incomplete filter by the validator (LFE-11017), so it must
// serialize QUOTED — otherwise a committed free-text searchQuery like `type`
// (e.g. a legacy URL/saved view) re-derives as a red chip instead of a valid
// literal search. `phraseInternal` is true when the word is glued to another
// free-text word (part of a multi-word phrase like `type error`): those must
// NOT be quoted per-word, or the phrase corrupts to `"type" error`. Mirror
// invariant with validate.ts's standalone-field-token check.
function nodeContainsFilter(node: ASTNode | undefined): boolean {
  if (node === undefined) return false;
  switch (node.kind) {
    case "filter":
      return true;
    case "text":
      return false;
    case "not":
      return nodeContainsFilter(node.child);
    case "and":
    case "or":
      return node.children.some(nodeContainsFilter);
  }
}

function serializeText(
  node: TextNode,
  phraseInternal: boolean,
  registry: FieldRegistry,
): string {
  if (!phraseInternal && registry.resolveField(node.value) !== null) {
    return quote(node.value);
  }
  // Otherwise route through serializeValue so bare keywords (AND/OR/NOT) and
  // leading-operator/hyphen free text still get quoted and reparse as text.
  return serializeValue(node.value);
}

export function serialize(
  ast: ASTNode | null,
  registry: FieldRegistry = EVENTS_FIELD_REGISTRY,
): string {
  if (ast === null) return "";
  switch (ast.kind) {
    case "filter":
      return serializeFilter(ast);
    case "text":
      // A top-level lone text node is standalone by definition.
      return serializeText(ast, false, registry);
    case "not": {
      const child = ast.child;
      if (child.kind === "filter") return `-${serializeFilter(child)}`;
      const sameField = sameFieldOrGroup(child);
      if (sameField !== null) return serializeSameFieldOr(sameField, true);
      if (child.kind === "not") return `NOT (${serialize(child, registry)})`;
      if (child.kind === "text") return `NOT ${serialize(child, registry)}`;
      return `NOT (${serialize(child, registry)})`;
    }
    case "and":
      // Nested groups keep their parens: OR for precedence, AND so the
      // canonical text reparses to the same structure (a bare "a b AND c"
      // would flatten).
      return ast.children
        .map((c, i) => {
          if (c.kind === "or") {
            return sameFieldOrGroup(c) !== null
              ? serialize(c, registry)
              : `(${serialize(c, registry)})`;
          }
          if (c.kind === "and") return `(${serialize(c, registry)})`;
          // A text child glued to a text sibling is part of a phrase — don't
          // force-quote a field-name word inside it (see serializeText).
          if (c.kind === "text") {
            const children = ast.children;
            const prev = children[i - 1];
            const next = children[i + 1];
            const phraseInternal =
              prev?.kind === "text" || next?.kind === "text";
            // Keep a phrase's non-uppercase "and" bare, in the case the user
            // typed, so `terms and conditions` round-trips as that phrase.
            // Next to a filter it must be quoted, or the next parse would
            // read it as the operator and drop it. Exact `AND` is an operator
            // and never reaches this text node.
            if (
              c.value.toLowerCase() === "and" &&
              c.value !== "AND" &&
              !nodeContainsFilter(prev) &&
              !nodeContainsFilter(next)
            ) {
              return c.value;
            }
            return serializeText(c, phraseInternal, registry);
          }
          return serialize(c, registry);
        })
        .join(" ");
    case "or": {
      const sameField = sameFieldOrGroup(ast);
      if (sameField !== null) return serializeSameFieldOr(sameField);
      // A nested OR group (e.g. "a OR (b OR c)") must keep its parens or the
      // chain flattens on reparse; AND children reparse correctly bare
      // (implicit AND binds tighter than OR).
      return ast.children
        .map((c) =>
          c.kind === "or"
            ? `(${serialize(c, registry)})`
            : serialize(c, registry),
        )
        .join(" OR ");
    }
  }
}
