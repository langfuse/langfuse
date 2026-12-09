// Span-local structured edits over query text, with an AST-surgery fallback.
//
// Primary path: rewrite the smallest relevant slice of the text, preserving
// the user's aliases and surrounding formatting. Every result is re-parsed;
// if a splice would leave invalid text (removing a token from inside a group,
// stranding empty parens, …) the edit falls back to AST surgery + canonical
// reserialize — structured edits NEVER produce an uncommittable string.

import type { ScoreTypeContext } from "./adapter";
import { type ASTNode, type Span, astEquals, removeNodeBySpan } from "./ast";
import {
  EVENTS_FIELD_REGISTRY,
  isKnownKeyedOptionValue,
  loadedKeyedOptionMaps,
  type FieldRegistry,
} from "./fields";
import { findClosingQuote, parse, serialize } from "./langQ";
import { validateQuery } from "./validate";

function spliceSpan(
  text: string,
  from: number,
  to: number,
  replacement: string,
): string {
  let start = from;
  let end = to;
  if (replacement === "") {
    // Swallow one adjacent separator space so we don't leave double gaps.
    if (start > 0 && text[start - 1] === " ") start--;
    else if (end < text.length && text[end] === " ") end++;
  }
  return (text.slice(0, start) + replacement + text.slice(end)).trim();
}

/**
 * Splice, then verify; fall back to AST surgery when the splice is unsafe.
 *
 * A parse check alone is not enough: a splice can stay syntactically valid yet
 * change the semantics of the *untouched* subtrees. Removing `level:ERROR`
 * from `NOT level:ERROR env:dev` splices to `NOT env:dev`, which parses — but
 * the orphaned `NOT` keyword re-binds to `env:dev` and silently flips its
 * polarity. So accept the splice only when it reparses into the same AST as
 * the surgical removal (which collapses the stranded `NOT`); otherwise
 * reserialize the surgery result.
 */
function removeWithFallback(
  text: string,
  ast: ASTNode,
  span: Span,
  originalValid: boolean,
  registry: FieldRegistry,
): string {
  const surgical = removeNodeBySpan(ast, span);
  const spliced = spliceSpan(text, span.from, span.to, "");
  const reparsed = parse(spliced, registry);
  // Accept the splice when it reparses to the SAME AST as the surgical removal
  // AND it is no worse than before: either valid, or the query was ALREADY
  // invalid so we're not introducing breakage. The latter preserves a fragment
  // the user typed and the parser flags — `-foo` stays `-foo` (red), not
  // silently canonicalized to a `foo` search the user never confirmed. A splice
  // that NEWLY breaks a previously-valid query (a stranded `(OR …)`, empty
  // parens) or whose AST differs (a stranded NOT rebinding onto the neighbor)
  // reserializes the clean surgical AST instead.
  if (astEquals(reparsed.ast, surgical) && (reparsed.valid || !originalValid)) {
    return spliced;
  }
  return serialize(surgical, registry);
}

function scanParenPairs(text: string): Array<{ open: number; close: number }> {
  const stack: number[] = [];
  const pairs: Array<{ open: number; close: number }> = [];
  let i = 0;
  while (i < text.length) {
    const c = text[i]!;
    if (c === '"') {
      const close = findClosingQuote(text, i);
      i = close === -1 ? text.length : close + 1;
      continue;
    }
    if (c === "(") stack.push(i);
    else if (c === ")") {
      const open = stack.pop();
      if (open !== undefined) pairs.push({ open, close: i });
    }
    i++;
  }
  return pairs;
}

/** Collapse whitespace runs to single spaces — never inside quotes. */
function collapseSpacesOutsideQuotes(text: string): string {
  let out = "";
  let pendingSpace = false;
  let i = 0;
  while (i < text.length) {
    const c = text[i]!;
    if (/\s/.test(c)) {
      pendingSpace = true;
      i++;
      continue;
    }
    if (pendingSpace && out.length > 0) out += " ";
    pendingSpace = false;
    if (c === '"') {
      const close = findClosingQuote(text, i);
      const end = close === -1 ? text.length : close + 1;
      out += text.slice(i, end);
      i = end;
      continue;
    }
    out += c;
    i++;
  }
  return out;
}

/**
 * Normalize a structured-edit result: collapse whitespace and strip paren
 * pairs that are PROVABLY redundant — a pair is removed only when the text
 * still parses and the AST is structurally identical, so necessary grouping
 * can never be lost. Only structured edits normalize; typed text is
 * preserved as-is.
 * @internal
 */
export function tidyQueryText(
  text: string,
  registry: FieldRegistry = EVENTS_FIELD_REGISTRY,
): string {
  let current = collapseSpacesOutsideQuotes(text).trim();
  let parsed = parse(current, registry);
  if (!parsed.valid) return current;

  let changed = true;
  while (changed) {
    changed = false;
    for (const { open, close } of scanParenPairs(current)) {
      const candidate = collapseSpacesOutsideQuotes(
        current.slice(0, open) +
          current.slice(open + 1, close) +
          current.slice(close + 1),
      ).trim();
      const res = parse(candidate, registry);
      if (res.valid && astEquals(res.ast, parsed.ast)) {
        current = candidate;
        parsed = res;
        changed = true;
        break; // pair indices shifted — rescan
      }
    }
  }
  return current;
}

function findParenExtent(node: ASTNode, target: Span): Span | null {
  const ownSpan =
    node.kind === "and" || node.kind === "or" ? undefined : node.span;
  if (
    ownSpan !== undefined &&
    ownSpan.from === target.from &&
    ownSpan.to === target.to
  ) {
    return node.parenSpan ?? null;
  }
  switch (node.kind) {
    case "filter":
    case "text":
      return null;
    case "not":
      return findParenExtent(node.child, target);
    case "and":
    case "or":
      for (const c of node.children) {
        const found = findParenExtent(c, target);
        if (found !== null) return found;
      }
      return null;
  }
}

/**
 * Remove the token at `span` from `text` (composer pill × / keyboard
 * removal). Span-local splice first; AST surgery + reserialize when the
 * splice would not reparse.
 */
export function removeToken(
  text: string,
  span: Span,
  registry: FieldRegistry = EVENTS_FIELD_REGISTRY,
): string {
  const parsed = parse(text, registry);
  if (parsed.ast === null) return text;
  // Prefer the paren extent when the span identifies a parenthesized node.
  const target = findParenExtent(parsed.ast, span) ?? span;
  return tidyQueryText(
    removeWithFallback(text, parsed.ast, target, parsed.valid, registry),
    registry,
  );
}

function pruneUnknownKeyedOptionsNode(
  node: ASTNode,
  registry: FieldRegistry,
): ASTNode | null {
  switch (node.kind) {
    case "filter": {
      const ref = registry.resolveField(node.key);
      if (ref?.type !== "keyedOptions") return node;
      const optionMaps = loadedKeyedOptionMaps(registry, ref);
      if (optionMaps === null) return node;
      const kept = node.values.filter((value) =>
        isKnownKeyedOptionValue(optionMaps, value),
      );
      if (kept.length === node.values.length) return node;
      if (kept.length === 0) return null;
      return {
        ...node,
        values: kept,
        valueOp: kept.length > 1 ? node.valueOp : undefined,
      };
    }
    case "not": {
      const child = pruneUnknownKeyedOptionsNode(node.child, registry);
      if (child === null) return null;
      return child === node.child ? node : { ...node, child };
    }
    case "and":
    case "or": {
      let changed = false;
      const children: ASTNode[] = [];
      for (const child of node.children) {
        const next = pruneUnknownKeyedOptionsNode(child, registry);
        if (next !== child) changed = true;
        if (next !== null) children.push(next);
      }
      if (!changed) return node;
      if (children.length === 0) return null;
      if (children.length === 1) return children[0]!;
      return { ...node, children };
    }
    case "text":
      return node;
  }
}

/**
 * Remove unknown/retired values from loaded `keyedOptions` filters (dropping
 * clauses whose values are all stale, while preserving valid sibling values
 * and unrelated filters).
 */
export function removeUnknownKeyedOptions(
  text: string,
  registry: FieldRegistry = EVENTS_FIELD_REGISTRY,
  scoreTypes?: ScoreTypeContext,
): string {
  const validated = validateQuery(text, scoreTypes, registry);
  if (!validated.valid || validated.ast === null) return text;
  const pruned = pruneUnknownKeyedOptionsNode(validated.ast, registry);
  if (pruned === validated.ast) return text;
  if (pruned === null) return "";
  return tidyQueryText(serialize(pruned, registry), registry);
}
