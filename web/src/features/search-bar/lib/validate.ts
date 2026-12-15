// Semantic validation — the single "is this committable" gate.
//
// The tolerant parser accepts structurally-fine input that the flat Langfuse
// filter contract cannot represent (cross-field OR, junk values for typed
// fields, negations with no counterpart…). Commit must gate on BOTH, with
// span-carrying diagnostics so the editor can underline the offending token.
//
// Parity with the adapter is by construction: each top-level node is lowered
// through the real adapter and its errors become diagnostics at that node's
// span. `valid === true` therefore guarantees astToFilterState() lowers the
// whole query without errors.

import type { ASTNode, Span, TextNode } from "./ast";
import { astToFilterState, type ScoreTypeContext } from "./adapter";
import {
  EVENTS_FIELD_REGISTRY,
  isKnownKeyedOptionValue,
  loadedKeyedOptionMaps,
  type FieldRegistry,
} from "./fields";
import { parse, type Diagnostic, type ParseResult } from "./langQ";

export const MAX_QUERY_LENGTH = 64 * 1024;
/** @internal */
export const MAX_QUERY_DIAGNOSTICS = 100;
const MAX_SEARCH_QUERY_LENGTH = 2048;

function nodeSpan(node: ASTNode, textLength: number): Span {
  if (node.kind === "and" || node.kind === "or") {
    if (node.parenSpan) return node.parenSpan;
    const first = node.children[0];
    const last = node.children[node.children.length - 1];
    if (first && last) {
      return {
        from: nodeSpan(first, textLength).from,
        to: nodeSpan(last, textLength).to,
      };
    }
    return { from: 0, to: textLength };
  }
  return node.parenSpan ?? node.span ?? { from: 0, to: textLength };
}

/**
 * `has:` on a column that always has a value matches everything — and its
 * negation (`-has:` / `NOT has:`) lowers to `IS NULL`, which is vacuously
 * false on a non-nullable column, so it matches nothing. `negated` tracks
 * polarity through `NOT` so the warning states the right side.
 */
function hasFilterWarnings(
  node: ASTNode,
  textLength: number,
  out: Diagnostic[],
  negated = false,
  registry: FieldRegistry = EVENTS_FIELD_REGISTRY,
): void {
  switch (node.kind) {
    case "filter": {
      const ref = registry.resolveField(node.key);
      if (ref === null || ref.type !== "pseudo" || ref.id !== "has") return;
      for (const v of node.values) {
        const target = registry.resolveField(v);
        if (
          target !== null &&
          target.type === "field" &&
          !registry.nullableFieldIds.has(target.field.id)
        ) {
          const span = nodeSpan(node, textLength);
          out.push({
            from: span.from,
            to: span.to,
            severity: "warning",
            message: negated
              ? `"${target.field.id}" always has a value — this filter matches nothing`
              : `"${target.field.id}" always has a value — this filter matches everything`,
          });
        }
      }
      return;
    }
    case "text":
      return;
    case "not":
      hasFilterWarnings(node.child, textLength, out, !negated, registry);
      return;
    case "and":
    case "or":
      for (const c of node.children)
        hasFilterWarnings(c, textLength, out, negated, registry);
      return;
  }
}

/**
 * Collect STANDALONE free-text nodes — a text node that is NOT immediately
 * adjacent (within its containing AND/OR group) to another free-text node. A
 * run of adjacent free-text words is one contiguous phrase (`type error`), so
 * only a word standing on its own — alone, or isolated from other free text by
 * a filter (`name:x type`, `type name:x error`) — is a candidate incomplete
 * filter. `serializeText` in langQ.ts force-quotes with the SAME standalone
 * rule so the flag and the round-trip quoting stay in lockstep (mirror
 * invariant).
 */
function collectStandaloneTextNodes(node: ASTNode, out: TextNode[]): void {
  switch (node.kind) {
    case "text":
      out.push(node); // top-level / sole child — standalone by definition
      return;
    case "not":
      collectStandaloneTextNodes(node.child, out);
      return;
    case "and":
    case "or": {
      const kids = node.children;
      for (let i = 0; i < kids.length; i++) {
        const c = kids[i]!;
        if (c.kind !== "text") {
          collectStandaloneTextNodes(c, out);
          continue;
        }
        // Adjacent to another free-text word ⇒ part of a phrase, not a
        // standalone token — skip it.
        const glued =
          kids[i - 1]?.kind === "text" || kids[i + 1]?.kind === "text";
        if (!glued) out.push(c);
      }
      return;
    }
    case "filter":
      return;
  }
}

/**
 * A bare word that resolves to a field name (`type`, `level`, `env`, …) is
 * almost always a filter the user started and did not finish — not free text.
 * Left as free text it silently lowers to a full-text `searchQuery` and wipes
 * the results with no signal (LFE-11017), while the analogous `type:` (colon, no
 * value) already errors. Treat it as an incomplete filter so it renders red and
 * is excluded from the query, consistent with the dangling dot-prefix guard
 * (`metadata.`) in the adapter.
 *
 * Scoped to STANDALONE free-text tokens (see `collectStandaloneTextNodes`): a
 * deliberate multi-word phrase that happens to contain a field word ("type
 * error", "content type") is one contiguous-substring `searchQuery`, not a
 * filter, so it is left untouched — a word glued to other free text is never
 * flagged. Quoting escapes a single word back to literal text (`"type"`) — the
 * same escape hatch the reserved keywords (`and`/`or`/`not`) use, and the reason
 * the serializer force-quotes a standalone field-name free-text value.
 */
function incompleteFieldTokenDiagnostics(
  ast: ASTNode,
  out: Diagnostic[],
  registry: FieldRegistry,
): void {
  const texts: TextNode[] = [];
  collectStandaloneTextNodes(ast, texts);
  for (const node of texts) {
    if (node.quoted || node.span === undefined) continue;
    if (registry.resolveField(node.value) === null) continue;
    out.push({
      from: node.span.from,
      to: node.span.to,
      severity: "error",
      message: `Incomplete filter "${node.value}" — add a value (e.g. ${node.value}:value) or quote "${node.value}" to search as text`,
    });
  }
}

function labeledOptionValueDiagnostics(
  node: ASTNode,
  textLength: number,
  out: Diagnostic[],
  registry: FieldRegistry,
): void {
  if (node.kind === "not") {
    labeledOptionValueDiagnostics(node.child, textLength, out, registry);
    return;
  }
  if (node.kind === "and" || node.kind === "or") {
    for (const child of node.children) {
      labeledOptionValueDiagnostics(child, textLength, out, registry);
    }
    return;
  }
  if (node.kind !== "filter") return;

  const ref = registry.resolveField(node.key);
  if (ref?.type === "field") {
    if (ref.field.filterValueByDisplayValue === undefined) return;

    for (const value of node.values) {
      if (ref.field.filterValueByDisplayValue.has(value)) continue;
      const span = nodeSpan(node, textLength);
      out.push({
        from: span.from,
        to: span.to,
        severity: "error",
        message: `"${value}" is not a valid ${ref.field.label.toLowerCase()}`,
      });
    }
    return;
  }

  if (ref?.type === "keyedOptions") {
    const optionMaps = loadedKeyedOptionMaps(registry, ref);
    if (optionMaps === null) return;

    const unknownValues: string[] = [];
    for (const value of node.values) {
      if (isKnownKeyedOptionValue(optionMaps, value)) continue;
      if (!unknownValues.includes(value)) unknownValues.push(value);
    }
    if (unknownValues.length === 0) return;

    const span = nodeSpan(node, textLength);
    out.push({
      from: span.from,
      to: span.to,
      severity: "warning",
      code: "unknown-keyed-option",
      message:
        unknownValues.length === 1
          ? `"${unknownValues[0]}" no longer exists in ${ref.namespace}.${ref.key}`
          : `${unknownValues.length} values no longer exist in ${ref.namespace}.${ref.key}`,
    });
  }
}

export function semanticDiagnostics(
  ast: ASTNode | null,
  textLength: number,
  scoreTypes?: ScoreTypeContext,
  registry: FieldRegistry = EVENTS_FIELD_REGISTRY,
): Diagnostic[] {
  const out: Diagnostic[] = [];
  if (ast === null) return out;

  // A standalone bare field-name word (no operator/value) is an incomplete
  // filter, not free text — checked over the WHOLE tree (not per top-level
  // node) so the adjacency scoping can see each text node's siblings.
  incompleteFieldTokenDiagnostics(ast, out, registry);
  labeledOptionValueDiagnostics(ast, textLength, out, registry);

  // Lower each top-level node independently so error spans point at the
  // offending node instead of the whole query. The lowering must see the same
  // scoreTypes the commit-time lowering does, or the two disagree on score
  // routing and a clean validation hides an error the commit then drops.
  const topLevel: ASTNode[] = ast.kind === "and" ? ast.children : [ast];
  const termRegistry = registry.filterStateErrors
    ? { ...registry, filterStateErrors: undefined }
    : registry;
  const {
    errors: wholeQueryErrors,
    errorCodes: wholeQueryErrorCodes,
    searchQuery,
  } = astToFilterState(ast, scoreTypes, registry);
  let firstCompatibilityScope: ASTNode | undefined;
  for (const node of topLevel) {
    const ref = node.kind === "filter" ? registry.resolveField(node.key) : null;
    const isCompatibilityScope = ref?.type === "pseudo" && ref.id === "in";
    // Include the first accepted scope so duplicate selections are diagnosed
    // at the later token, using the same adapter rule as whole-query lowering.
    const term: ASTNode =
      isCompatibilityScope && firstCompatibilityScope
        ? { kind: "and", children: [firstCompatibilityScope, node] }
        : node;
    const { errors, errorCodes, searchType } = astToFilterState(
      term,
      scoreTypes,
      termRegistry,
    );
    if (isCompatibilityScope && searchType !== null) {
      if (firstCompatibilityScope === undefined) {
        firstCompatibilityScope = node;
      }
    }
    const span = nodeSpan(node, textLength);
    for (const message of errors) {
      // A compatibility scope uses a phrase elsewhere in the query. Keep its
      // precise error span only when the complete query confirms the error.
      if (isCompatibilityScope && !wholeQueryErrors.includes(message)) continue;
      const code = errorCodes?.get(message);
      out.push({
        from: span.from,
        to: span.to,
        severity: "error",
        message,
        ...(code ? { code } : {}),
      });
    }
    hasFilterWarnings(node, textLength, out, false, registry);
  }

  // Some view contracts constrain the complete filter set (for example, one
  // filter per column). Check the complete lowering as well as each term so
  // draft validation and commit validation share the same backend boundary.
  {
    const span = nodeSpan(ast, textLength);
    // Search text is stored directly in the URL, independently of the
    // structured filters' long-value storage fallback.
    if (searchQuery !== null && searchQuery.length > MAX_SEARCH_QUERY_LENGTH) {
      out.push({
        ...span,
        severity: "error",
        message: `Search text is too long (${searchQuery.length} chars, max ${MAX_SEARCH_QUERY_LENGTH})`,
      });
    }
    for (const message of wholeQueryErrors) {
      if (!out.some((diagnostic) => diagnostic.message === message)) {
        const code = wholeQueryErrorCodes?.get(message);
        out.push({
          ...span,
          severity: "error",
          message,
          ...(code ? { code } : {}),
        });
      }
    }
  }

  return out;
}

/**
 * The parser and the adapter both run the same operator-/field-validity checks
 * (operatorIssue, ref resolution), so a single filter typo surfaces twice once
 * the two lists are merged — and the composer joins all messages into the
 * global tooltip + aria-live region, announcing it twice. parse() already
 * dedupes its own list by exact span+message, but the parser anchors the
 * unknown-field diagnostic at the key span (`xyz`) while the adapter wraps at
 * the full term span (`xyz:1`), so an exact key misses that pair. Drop a later
 * diagnostic whose severity+message duplicates an earlier kept one AND whose
 * span overlaps it — two distinct tokens never overlap, so per-token underlines
 * are preserved.
 */
function dedupeMergedDiagnostics(diagnostics: Diagnostic[]): Diagnostic[] {
  const kept: Diagnostic[] = [];
  for (let index = 0; index < diagnostics.length; index++) {
    const d = diagnostics[index]!;
    const dup = kept.some(
      (k) =>
        k.severity === d.severity &&
        k.message === d.message &&
        k.from < d.to &&
        d.from < k.to,
    );
    if (dup) continue;
    // Bound overlap comparisons and UI output without hiding a later error
    // behind an initial run of warnings.
    if (kept.length === MAX_QUERY_DIAGNOSTICS) {
      let { from, to, severity } = d;
      for (
        let hiddenIndex = index + 1;
        hiddenIndex < diagnostics.length;
        hiddenIndex++
      ) {
        const hidden = diagnostics[hiddenIndex]!;
        from = Math.min(from, hidden.from);
        to = Math.max(to, hidden.to);
        if (hidden.severity === "error") severity = "error";
      }
      kept.push({
        from,
        to,
        severity,
        message: `Only the first ${MAX_QUERY_DIAGNOSTICS} query diagnostics are shown.`,
      });
      break;
    }
    kept.push(d);
  }
  return kept;
}

/**
 * parse() + semantic checks + length cap, merged. `valid === true` guarantees
 * the adapter can lower the query — the one commit gate. `scoreTypes` must
 * match what the commit-time lowering uses so the two stay in parity.
 */
export function validateQuery(
  text: string,
  scoreTypes?: ScoreTypeContext,
  registry: FieldRegistry = EVENTS_FIELD_REGISTRY,
): ParseResult {
  const res = parse(text, registry);
  const unmergedDiagnostics = res.diagnostics.concat(
    semanticDiagnostics(res.ast, text.length, scoreTypes, registry),
  );
  if (text.length > MAX_QUERY_LENGTH) {
    unmergedDiagnostics.push({
      from: 0,
      to: text.length,
      severity: "error",
      message: `Query is too long (${text.length} chars, max ${MAX_QUERY_LENGTH})`,
    });
  }
  const diagnostics = dedupeMergedDiagnostics(unmergedDiagnostics);
  return {
    ast: res.ast,
    diagnostics,
    valid: !diagnostics.some((d) => d.severity === "error"),
  };
}
