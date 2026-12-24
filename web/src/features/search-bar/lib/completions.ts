/* eslint-disable no-nested-ternary */
// Completion planning — pure functions, zero React/DOM.
//
// Given the active input text + caret, produce a CompletionPlan the popover
// renders and the composer applies. Token boundaries come from the shared
// lexer (termAt / splitOutsideQuotes), so quoted phrases with spaces stay one
// token and colons/commas inside quotes never split stages.
//
// Every filter type gets a guided value stage — numbers/datetimes offer their
// operators with unit-aware examples, text fields offer the positional `*` glob
// match refinements (*v* contains, v* starts, *v ends, =v exact), metadata/
// scores suggest observed keys and values, has: enumerates its domain, and free
// text (plus input:/output:) offers scoped full-text search rewrites.

import {
  groupedValueSeparator,
  indexOfOutsideQuotes,
  isBooleanOperatorToken,
  lexTokens,
  parseGlob,
  parse,
  serializeOperand,
  serializeValue,
  splitOutsideQuotes,
  termAt,
} from "./langQ";
import {
  canonicalKey,
  EVENTS_FIELD_REGISTRY,
  SCORE_COLUMNS,
  type FieldDef,
  type FieldRegistry,
  type FieldRef,
} from "./fields";
import { quoteIfNeeded } from "./quoting";
import {
  readTargetPrefix,
  resolveFilterTarget,
  supportsFilterTarget,
  serializeTarget,
  targetReference,
} from "./targeting";
import type { ASTNode, FilterNode, Span } from "./ast";
import { semanticDiagnostics, validateQuery } from "./validate";
import { filterRank, rankFilter } from "./rank";
import { valueQueryRank } from "./value-match";
import type { ObservedOptions } from "./observed-options";

type CompletionStage = "empty" | "field" | "value" | "operator" | "recent";

export type CompletionOption =
  | {
      id: string;
      kind: "field";
      label: string;
      detail?: string;
      fieldId: string;
      /** Score-name options only: the level(s) the name exists at, rendered as
       *  ScoreTag(s) in the listbox (global score-level coding, LFE-10596). */
      scoreLevels?: readonly ("observation" | "trace")[];
    }
  | {
      id: string;
      kind: "value";
      label: string;
      detail?: string;
      value: string;
      /** Query syntax, when it differs from the displayed logical value. */
      insert?: string;
      active?: boolean;
    }
  | {
      id: string;
      kind: "operator";
      label: string;
      detail?: string;
      insert: string;
    }
  | {
      id: string;
      kind: "pattern";
      label: string;
      textClassName?: string;
      detail?: string;
      insert: string;
      /** Incomplete target or field prefixes keep the caret inside the term. */
      requiresInput?: boolean;
      /** When set, the pick replaces THIS span instead of the plan's — used by
       *  scope rewrites that wrap the whole coalesced free-text run, not just
       *  the token under the caret. */
      replaceSpan?: { from: number; to: number };
    }
  | { id: string; kind: "recent"; label: string; query: string }
  | {
      id: string;
      kind: "preset";
      label: string;
      detail?: string;
      query: string;
    };

type CompletionSection = { title: string; options: CompletionOption[] };

export type QueryPresetSection = {
  title: string;
  options: Array<{
    id: string;
    label: string;
    detail?: string;
    query: string;
  }>;
};

export type CompletionPlan = {
  stage: CompletionStage;
  /** Span in the active INPUT text that an accepted option replaces. */
  from: number;
  to: number;
  sections: CompletionSection[];
  /** Value stage waiting on observed values (popover shows a loading row). */
  loading: boolean;
  /**
   * Lazy filter-options: the option columns this stage needs but does not yet
   * have in `observed`. The composer relays these to the table so it requests
   * just those facets on demand (e.g. typing `userId:` loads the userId values).
   * Always valid filter-options column ids; empty/absent when nothing is needed.
   */
  requestColumns?: readonly string[];
  /** Defaults to false; useful for incomplete grouped value entry. */
  keepOpenOnPick?: boolean;
  /**
   * Highlight the first option on open. True only when the user TYPED a
   * partial token that the options complete — then Enter picks the match.
   * Empty terms and exact-complete tokens highlight nothing, so Enter falls
   * through to committing the query (defaults to false).
   */
  autoHighlight?: boolean;
};

const SECTION_SUGGESTIONS = "Suggestions";
/** @internal */
export const SECTION_FIELDS = "Fields";
/** @internal */
export const SECTION_MATCHING_FILTERS = "Matching filters";
/** @internal */
export const SECTION_VALUES = "Observed values";
const SECTION_OPERATORS = "Operators";
const SECTION_PATTERNS = "Patterns";
const SECTION_PRESENCE = "Presence";
/** @internal */
export const SECTION_RECENT = "Recent searches";
/** @internal */
export const SECTION_MATCH_OPS = "Match operators";
/** @internal */
export const SECTION_COMPARE_OPS = "Comparisons";
const SECTION_KEYS = "Observed keys";
const SECTION_SCORE_NAMES = "Score names";
const SECTION_SEARCH_IN = "Full-text search";

const MAX_RECENTS_SHOWN = 5;
const MAX_PRESETS_SHOWN = 10;

// Operators insert with a trailing space so they tokenize out of the input
// immediately; patterns are complete expressions and merge on accept.
// No OR here: the flat filter contract has no cross-field OR — any-of values
// go through `field:(a OR b)` (see PATTERN_OPTIONS).
const OPERATOR_OPTIONS: CompletionOption[] = [
  { id: "op:AND", kind: "operator", label: "AND", insert: "AND " },
  { id: "op:NOT", kind: "operator", label: "NOT", insert: "NOT " },
];

const PATTERN_OPTIONS: CompletionOption[] = [
  {
    id: "pat:contains",
    kind: "pattern",
    label: "field:*value*",
    detail: "contains",
    insert: "name:*chat*",
  },
  {
    id: "pat:anyof",
    kind: "pattern",
    label: "field:(a OR b)",
    detail: "any of",
    insert: "level:(ERROR OR WARNING)",
  },
  {
    id: "pat:negation",
    kind: "pattern",
    label: "-field:value",
    detail: "negation (none of)",
    insert: "-environment:",
  },
  {
    id: "pat:comparison",
    kind: "pattern",
    label: "latency:>2",
    detail: "numeric comparison (seconds)",
    insert: "latency:>2",
  },
  {
    id: "pat:has",
    kind: "pattern",
    label: "has:field",
    detail: "field has a value (-has: for missing)",
    insert: "has:",
  },
  {
    id: "pat:allof",
    kind: "pattern",
    label: "tags:(a AND b)",
    detail: "array all-of",
    insert: "tags:(",
  },
];

// Ranking (prefix-before-substring) lives in ./rank so the filter sidebar's
// per-facet value search can share it — see that module's header.

function suggestedSearchScopes(registry: FieldRegistry) {
  const defaults = new Set(registry.defaultSearchType);
  return Object.entries(registry.searchScopes).filter(
    ([, scope]) =>
      new Set(scope.searchType).size !== defaults.size ||
      scope.searchType.some((type) => !defaults.has(type)),
  );
}

function fieldOptions(
  registry: FieldRegistry,
  includeVirtual = true,
  observed?: ObservedOptions,
): CompletionOption[] {
  const opts: CompletionOption[] = registry.fields
    .filter((field) => field.directFilter !== false)
    .map((f: FieldDef) => ({
      id: `field:${f.id}`,
      kind: "field",
      label: f.id,
      detail: f.description,
      fieldId: f.id,
    }));
  if (includeVirtual && registry.allowFreeText) {
    opts.push(
      ...suggestedSearchScopes(registry).map(([id, scope]) => ({
        id: `field:${id}`,
        kind: "field" as const,
        label: id,
        detail: scope.description,
        fieldId: id,
      })),
    );
  }
  if (includeVirtual) {
    for (const [namespace, column] of Object.entries(
      registry.keyedOptionNamespaces ?? {},
    )) {
      const promoted = registry.promoteKeyedOptionKeys
        ? observedValues(observed, column)
        : [];
      if (promoted.length > 0) {
        for (const o of promoted) {
          opts.push({
            id: `key:${namespace}.${o.value}`,
            kind: "field",
            label: `${namespace}.${o.value}`,
            detail:
              o.type ?? (o.count !== undefined ? String(o.count) : undefined),
            fieldId: `${namespace}.${quoteIfNeeded(o.value)}`,
          });
        }
      } else {
        opts.push({
          id: `field:${namespace}.`,
          kind: "field",
          label: `${namespace}.`,
          detail: `${namespace} by key, e.g. ${namespace}.<key>:<value>`,
          fieldId: `${namespace}.`,
        });
      }
    }
  }
  if (includeVirtual && registry.metadata) {
    opts.push({
      id: "field:metadata.",
      kind: "field",
      label: "metadata.",
      detail: "metadata key path, e.g. metadata.region:=eu",
      fieldId: "metadata.",
    });
  }
  if (includeVirtual) {
    for (const namespace of Object.keys(registry.metadataNamespaces ?? {})) {
      opts.push({
        id: `field:${namespace}.`,
        kind: "field",
        label: `${namespace}.`,
        detail: `${namespace} key path`,
        fieldId: `${namespace}.`,
      });
    }
  }
  if (includeVirtual && registry.scores) {
    opts.push(
      // `scores.` is level-agnostic (LFE-10596): one entry point for every
      // score. The legacy `traceScores.` namespace still parses and lowers
      // (saved queries/URLs keep working) but is no longer offered — two
      // score entry points confused users.
      {
        id: "field:scores.",
        kind: "field",
        label: "scores.",
        detail:
          "score by name, e.g. scores.accuracy:>0.8 or scores.feedback:positive",
        fieldId: "scores.",
      },
    );
  }
  if (includeVirtual && registry.allowPresence !== false) {
    // Written per view where it matters (see FieldRegistry.hasExample); the
    // first nullable field is only the fallback. `has:endTime` on a view
    // without endTime advertises a filter that cannot resolve.
    const example = registry.hasExample ?? registry.nullableFields()[0]?.id;
    opts.push({
      id: "field:has",
      kind: "field",
      label: "has",
      detail: example
        ? `field has a value, e.g. has:${example} (-has: for missing)`
        : "field has a value (-has: for missing)",
      fieldId: "has",
    });
  }
  return opts;
}

/**
 * Move the option for `fieldId` to the front of `options`. When it is absent
 * (rank-filtering dropped it) and `pool` is given, prepend it from the pool
 * instead — used to guarantee an exactly-named field is always offered.
 */
function hoistFieldOption(
  options: CompletionOption[],
  fieldId: string,
  pool?: CompletionOption[],
): CompletionOption[] {
  const index = options.findIndex(
    (o) => o.kind === "field" && o.fieldId === fieldId,
  );
  if (index !== -1) {
    return [
      options[index]!,
      ...options.slice(0, index),
      ...options.slice(index + 1),
    ];
  }
  const fromPool = pool?.find(
    (o) => o.kind === "field" && o.fieldId === fieldId,
  );
  return fromPool ? [fromPool, ...options] : options;
}

// Ready-to-run query suggestions for the empty state: the top observed value
// of a few showcase fields, inserted as complete filters.
const SUGGESTION_FIELDS = ["level", "type", "environment", "name"];

function querySuggestionOptions(
  observed: ObservedOptions | undefined,
  registry: FieldRegistry,
): CompletionOption[] {
  if (observed === undefined) return [];
  const out: CompletionOption[] = [];
  for (const fieldId of SUGGESTION_FIELDS) {
    if (registry.resolveField(fieldId) === null) continue;
    const top = observed[fieldId]?.[0];
    if (top === undefined) continue;
    const ref = registry.resolveField(fieldId);
    const exact = ref?.type === "field" && ref.field.exactSuggestions;
    const insert = `${fieldId}:${exact ? "=" : ""}${serializeValue(top.value)}`;
    out.push({
      id: `suggest:${insert}`,
      kind: "pattern",
      label: insert,
      detail: top.count !== undefined ? String(top.count) : undefined,
      insert,
    });
  }
  return out;
}

// ---- contextual facet-value matches for a bare typed term ----
//
// Typing `mcp` should not ONLY offer full-text search: when an already-loaded
// facet contains a matching value (say toolNames has `mcp`), the concrete
// `toolNames:mcp` filter is almost always what the user is reaching for. This
// scans the observed map — LOADED columns only, by design: suggestions mirror
// what the facet sidebar can currently show, and typing must never fan out
// on-demand option fetches (the lazy-column mechanism exists to avoid exactly
// that) — plus each field's closed enum (`knownValues`), which is known before
// any facet loads. It surfaces the best few as ready-to-run rewrites of the
// free-text run, exactly parallel to the input:/output: scope switches.

/** Fields whose values are meaningful bare-term match targets: the
 *  option-backed columns plus textSearch fields that keep a value picker
 *  (id/name). Booleans/numbers/datetimes never match here — their observed
 *  lists are empty or non-enumerated. */
function isValueMatchField(field: FieldDef): boolean {
  return (
    field.directFilter !== false &&
    (field.syncMode === "exactOption" ||
      field.syncMode === "arrayOption" ||
      field.suggestObservedValues === true)
  );
}

/** A 1-char term matches half the dataset; require a real prefix. */
const MIN_VALUE_MATCH_LENGTH = 2;
/** Popover budget: the section competes with fields + full-text, keep it tight. */
const MAX_VALUE_MATCHES = 3;

/**
 * Ready-to-run `field:value` rewrites of the free-text run. Closed enum values
 * match even while facets are still loading; other values come from loaded
 * observed columns only. Exact matches rank above prefix matches above
 * substring matches (a plural query matches its singular exactly). Closed
 * enums skip the substring tier. Ties prefer
 * a closed enum over a high-cardinality value, then the higher observed count.
 * Replaces the WHOLE run via replaceSpan, like the scope switches.
 */
function matchingFilterOptions(
  typed: string,
  observed: ObservedOptions | undefined,
  span: { from: number; to: number },
  registry: FieldRegistry,
): { options: CompletionOption[]; matchedClosedEnum: boolean } {
  if (typed.length < MIN_VALUE_MATCH_LENGTH) {
    return { options: [], matchedClosedEnum: false };
  }
  const q = typed.toLowerCase();
  const ranked: Array<{
    rank: number;
    count: number;
    catalog: boolean;
    option: CompletionOption;
  }> = [];
  const valueMatchFields = registry.fields.filter(isValueMatchField);
  for (const f of valueMatchFields) {
    const byValue = new Map<string, { count: number; catalog: boolean }>();
    for (const known of f.knownValues ?? []) {
      byValue.set(known, { count: 0, catalog: true });
    }
    for (const o of observedValues(observed, f.id)) {
      const existing = byValue.get(o.value);
      byValue.set(o.value, {
        count: o.count ?? existing?.count ?? 0,
        catalog: existing?.catalog ?? false,
      });
    }
    for (const [value, meta] of byValue) {
      const rank = valueQueryRank(value.toLowerCase(), q);
      // Closed enums stay exact / prefix / plural. A substring would make a
      // two-letter query (`er`) suggest half the observation types.
      if (rank === null || (meta.catalog && rank > 1)) continue;
      const insert = `${f.id}:${f.exactSuggestions ? "=" : ""}${serializeValue(value)}`;
      ranked.push({
        rank,
        count: meta.count,
        catalog: meta.catalog,
        option: {
          id: `match:${insert}`,
          kind: "pattern",
          label: insert,
          detail: f.description,
          insert,
          replaceSpan: span,
        },
      });
    }
  }
  for (const [namespace, column] of Object.entries(
    registry.keyedOptionNamespaces ?? {},
  )) {
    for (const key of observedValues(observed, column)) {
      const displayMap =
        registry.keyedOptionMaps?.[column]?.[key.value]
          ?.displayValueByFilterValue;
      for (const o of observedValues(observed, `${column}.${key.value}`)) {
        const display = displayMap?.get(o.value) ?? o.value;
        const rank = valueQueryRank(display.toLowerCase(), q);
        if (rank === null) continue;
        const insert = `${namespace}.${quoteIfNeeded(key.value)}:${serializeValue(display)}`;
        ranked.push({
          rank,
          count: o.count ?? 0,
          catalog: false,
          option: {
            id: `match:${insert}`,
            kind: "pattern",
            label: insert,
            detail: `${namespace}: ${key.value}`,
            insert,
            replaceSpan: span,
          },
        });
      }
    }
  }
  ranked.sort(
    (a, b) =>
      a.rank - b.rank ||
      Number(b.catalog) - Number(a.catalog) ||
      b.count - a.count,
  );
  const top = ranked.slice(0, MAX_VALUE_MATCHES);
  return {
    options: top.map((match) => match.option),
    matchedClosedEnum: top.some((match) => match.catalog),
  };
}

/**
 * Value-stage option list. An empty or exactly-matching typed value means the
 * caret sits on a COMPLETE value (click-to-edit): offer the full list with
 * the current value marked active and ranked first, so Enter re-picks it and
 * the dropdown reads as a switcher. A partial value means the user is typing:
 * prefix-filter.
 */
function valueOptions(
  all: CompletionOption[],
  typed: string,
): CompletionOption[] {
  if (typed.length === 0) return all;
  const exactIndex = all.findIndex(
    (o) => o.kind === "value" && o.value === typed,
  );
  if (exactIndex !== -1) {
    const exact = { ...all[exactIndex]!, active: true };
    return [exact, ...all.slice(0, exactIndex), ...all.slice(exactIndex + 1)];
  }
  const query = typed.toLowerCase();
  return all
    .map((option) => ({
      option,
      rank:
        option.kind === "value"
          ? valueQueryRank(option.value.toLowerCase(), query)
          : filterRank(option.label, typed),
    }))
    .filter(
      (entry): entry is { option: CompletionOption; rank: number } =>
        entry.rank !== null,
    )
    .sort((a, b) => a.rank - b.rank)
    .map((entry) => entry.option);
}

/** Closed-enum values that match a partial typed value and are not already
 *  in the observed list. An empty typed value stays the observed list. */
function knownValueOptions(
  field: FieldDef,
  typed: string,
  present: ReadonlySet<string>,
  grouped: boolean,
): CompletionOption[] {
  if (typed.length === 0) return [];
  const query = typed.toLowerCase();
  const options: CompletionOption[] = [];
  for (const value of field.knownValues ?? []) {
    if (present.has(value)) continue;
    if (valueQueryRank(value.toLowerCase(), query) === null) continue;
    options.push({
      id: `value:${value}`,
      kind: "value",
      label: value,
      value,
      insert:
        field.exactSuggestions && !grouped
          ? `=${serializeValue(value)}`
          : undefined,
    });
  }
  return options;
}

function recentOptions(
  recents: string[],
  currentQueryText: string,
  registry: FieldRegistry,
): CompletionOption[] {
  return (
    recents
      .filter((q) => q !== currentQueryText.trim())
      // Recents are stored per PROJECT, not per view, so a query typed on another
      // table can be offered here. Picking one that names a field this view does
      // not have would insert a query that cannot commit, so offer only the ones
      // that are valid against THIS registry.
      .filter((q) => validateQuery(q, undefined, registry).valid)
      .slice(0, MAX_RECENTS_SHOWN)
      .map((q, i) => ({
        id: `recent:${i}:${q}`,
        kind: "recent" as const,
        label: q,
        query: q,
      }))
  );
}

/**
 * `has:<field>` / `-has:<field>` for the nullable field the user is typing.
 * Presence filters are otherwise only reachable by knowing the `has:`
 * pseudo-field exists — typing the column name never revealed them.
 */
function presenceOptions(
  keyPart: string,
  registry: FieldRegistry,
  negated: boolean,
  rankedFields: CompletionOption[],
): CompletionOption[] {
  if (registry.allowPresence === false) return [];
  if (keyPart.length < 2) return [];
  const exact = registry.resolveField(keyPart);
  const candidate =
    exact?.type === "field"
      ? exact.field
      : // Not an exact match yet: offer it for the field the list is already
        // leading with, so the options appear WHILE typing the column name.
        (() => {
          const top = rankedFields[0];
          const id = top?.kind === "field" ? top.fieldId : null;
          const ref = id === null ? null : registry.resolveField(id);
          return ref?.type === "field" ? ref.field : null;
        })();
  if (candidate === null || candidate === undefined) return [];
  if (candidate.nullable !== true) return [];
  // The typed term already carries a `-`; insert only `has:` so the surviving
  // dash yields `-has:` (a second dash would splice `--has:`). Label/detail
  // must match that outcome — not the positive copy.
  if (negated) {
    return [
      {
        id: `presence:-has:${candidate.id}`,
        kind: "pattern",
        label: `-has:${candidate.id}`,
        detail: `${candidate.label} is missing`,
        insert: `has:${candidate.id} `,
      },
    ];
  }
  return [
    {
      id: `presence:has:${candidate.id}`,
      kind: "pattern",
      label: `has:${candidate.id}`,
      detail: `${candidate.label} has a value`,
      insert: `has:${candidate.id} `,
    },
    {
      id: `presence:-has:${candidate.id}`,
      kind: "pattern",
      label: `-has:${candidate.id}`,
      detail: `${candidate.label} is missing`,
      insert: `-has:${candidate.id} `,
    },
  ];
}

function queryPresetSections(
  presetSections: QueryPresetSection[],
  currentQueryText: string,
): CompletionSection[] {
  const current = currentQueryText.trim();
  const seenIds = new Set<string>();
  let remaining = MAX_PRESETS_SHOWN;
  return presetSections.flatMap((presetSection) => {
    if (remaining === 0) return [];
    const options: CompletionOption[] = [];
    for (const option of presetSection.options) {
      if (option.query === current || seenIds.has(option.id)) continue;
      seenIds.add(option.id);
      options.push({ ...option, kind: "preset" });
      remaining--;
      if (remaining === 0) break;
    }
    return section(presetSection.title, options);
  });
}

function section(
  title: string,
  options: CompletionOption[],
): CompletionSection[] {
  return options.length > 0 ? [{ title, options }] : [];
}

// ---- per-kind operator menus ----

/** Realistic threshold examples for numeric operator hints, by field id. */
const NUMERIC_EXAMPLE: Record<string, string> = {
  latency: "2",
  timeToFirstToken: "0.5",
  tokensPerSecond: "50",
  inputTokens: "1000",
  cachedInputTokens: "500",
  outputTokens: "500",
  totalTokens: "1500",
  inputCost: "0.001",
  cachedInputCost: "0.0005",
  outputCost: "0.001",
  totalCost: "0.01",
  promptVersion: "3",
  toolDefinitions: "3",
  toolCalls: "1",
  commentCount: "0",
};

const COMPARISON_LABELS: Array<{ symbol: string; name: string }> = [
  { symbol: ">", name: "greater than" },
  { symbol: ">=", name: "at least" },
  { symbol: "<", name: "less than" },
  { symbol: "<=", name: "at most" },
];

function numberOperatorOptions(
  fieldId: string,
  unit: string | undefined,
  example: string,
): CompletionOption[] {
  const unitNote = unit !== undefined ? ` (${unit})` : "";
  // No explicit `=` entry: a bare value already means equality (`latency:2`),
  // and an `=` option would either insert nothing (a silent dead-end pick) or
  // produce `latency:=2`, which the reverse adapter re-derives to the bare
  // `latency:2` — a visible rewrite echo. Typing the value is the equals path.
  return COMPARISON_LABELS.map(({ symbol, name }) => ({
    id: `vop:${symbol}`,
    kind: "operator",
    label: symbol,
    detail: `${name} — e.g. ${fieldId}:${symbol}${example}${unitNote}`,
    insert: symbol,
  }));
}

function datetimeOperatorOptions(fieldId: string): CompletionOption[] {
  return COMPARISON_LABELS.map(({ symbol, name }) => ({
    id: `vop:${symbol}`,
    kind: "operator",
    label: symbol,
    detail: `${name} — e.g. ${fieldId}:${symbol}2026-06-01`,
    insert: symbol,
  }));
}

// Glob/exact refinements for a value the user has already typed. Match ops are
// positional `*` wildcards, so they WRAP the typed value rather than prefix it
// (you type the value first, then anchor it). Caller only invokes this when
// `typed` is non-empty.
function matchOperatorOptions(
  typed: string,
  negated = false,
  // textSearch fields only: under negation, `-name:=v` is representable and
  // DISTINCT from the bare `-name:v`. The bare form lowers to `does not contain`
  // (substring); the exact form lowers to a `stringOptions none of` (exact
  // inequality — the facet "uncheck one value" shape). For option
  // fields the bare negated value already IS exact none-of, so exact is
  // redundant there and stays suppressed.
  allowNegatedExact = false,
): CompletionOption[] {
  // Quote the value through the serializer so a value with whitespace/grammar
  // chars (`My Test`) becomes `*"My Test"*` — one lexer token — instead of a
  // raw `*My Test*` the lexer would tear in half.
  const v = serializeValue(typed);
  const contains: CompletionOption = {
    id: "vop:contains",
    kind: "pattern",
    label: `*${v}*`,
    detail: "contains (same as the bare value)",
    insert: `*${v}*`,
  };
  const exact: CompletionOption = {
    id: "vop:exact",
    kind: "pattern",
    label: `=${v}`,
    detail: negated ? "exact (does not equal)" : "exact match",
    insert: `=${v}`,
  };
  // Under negation, starts/ends-with have no inverse operator (the validator
  // would reject them on the next derive), so only "contains" — and, on a
  // textSearch field, the distinct "exact" (-> does-not-equal / none-of) — are
  // offered; never drafts that can't commit.
  if (negated) return allowNegatedExact ? [contains, exact] : [contains];
  return [
    contains,
    {
      id: "vop:starts",
      kind: "pattern",
      label: `${v}*`,
      detail: "starts with",
      insert: `${v}*`,
    },
    {
      id: "vop:ends",
      kind: "pattern",
      label: `*${v}`,
      detail: "ends with",
      insert: `*${v}`,
    },
    exact,
  ];
}

/**
 * Match refinements for a typed metadata value, cheapest first: equality
 * (`=v`, what the bare value already means), starts with, contains, ends
 * with. Under negation only contains is representable (metadata has no
 * "does not equal").
 */
function metadataMatchOperatorOptions(
  typed: string,
  quoted: boolean,
  negated: boolean,
): CompletionOption[] {
  const v = serializeValue(typed);
  const pattern = (id: string, text: string, detail: string) => ({
    id,
    kind: "pattern" as const,
    label: text,
    detail,
    insert: text,
  });
  const contains = pattern("vop:contains", `*${v}*`, "contains");
  if (negated) return [contains];
  return [
    pattern("vop:exact", `=${serializeOperand(typed, quoted)}`, "equals"),
    pattern("vop:starts", `${v}*`, "starts with"),
    contains,
    pattern("vop:ends", `*${v}`, "ends with"),
  ];
}

// ---- key-path suggestions (metadata.*, scores.*, traceScores.*) ----

type PathKind = {
  prefix: string;
  canonical: string;
  level?: "observation" | "trace";
  metadataColumn?: string;
};

// Must mirror fields.ts TRACE_SCORE_PREFIXES / resolveField — every alias the
// parser resolves needs a suggestion entry, or that spelling parses but offers
// no score-name dropdown. (`tracescore.` singular matches the `score.`/`scores.`
// observation-level pair.)
const PATH_PREFIXES: PathKind[] = [
  { prefix: "metadata.", canonical: "metadata." },
  { prefix: "tracescores.", canonical: "traceScores.", level: "trace" },
  { prefix: "trace_scores.", canonical: "traceScores.", level: "trace" },
  { prefix: "tracescore.", canonical: "traceScores.", level: "trace" },
  { prefix: "scores.", canonical: "scores.", level: "observation" },
  { prefix: "score.", canonical: "scores.", level: "observation" },
];

function pathKindOf(
  keyPart: string,
  registry: FieldRegistry,
): { kind: PathKind; typedKey: string } | null {
  const lower = keyPart.toLowerCase();
  for (const [namespace, column] of Object.entries({
    ...registry.metadataNamespaces,
    ...registry.keyedOptionNamespaces,
  })) {
    const prefix = `${namespace}.`;
    if (lower.startsWith(prefix.toLowerCase())) {
      return {
        kind: { prefix, canonical: prefix, metadataColumn: column },
        typedKey: keyPart.slice(prefix.length),
      };
    }
  }
  for (const kind of PATH_PREFIXES) {
    if (kind.canonical === "metadata." && !registry.metadata) continue;
    if (kind.canonical === "scores." && !registry.scores) continue;
    if (kind.canonical === "traceScores." && !registry.traceScores) continue;
    if (lower.startsWith(kind.prefix)) {
      return { kind, typedKey: keyPart.slice(kind.prefix.length) };
    }
  }
  return null;
}

function observedValues(observed: ObservedOptions | undefined, column: string) {
  return observed?.[column] ?? [];
}

function keyPathOptions(
  kind: PathKind,
  typedKey: string,
  observed: ObservedOptions | undefined,
): { title: string; options: CompletionOption[] } {
  // Observed names with grammar chars (a colon, space, …) are offered with the
  // segment QUOTED so they re-lex as one token (`scores."Rouge Score"`):
  // `fieldId` is the inserted text (quoted), while `label` stays the bare,
  // readable form so it matches the user's typed prefix during ranking.
  const keyText = (name: string) => `${kind.canonical}${quoteIfNeeded(name)}`;
  // The user types the documented quoting syntax (`scores."Rou`), but labels are
  // bare — strip the surrounding quote chars from the typed segment so ranking
  // still matches (otherwise the first `"` drops every option and the popover
  // silently closes).
  const rankKey = typedKey.replace(/^"/, "").replace(/"$/, "");
  if (kind.canonical === "metadata." || kind.metadataColumn) {
    const options = observedValues(
      observed,
      kind.metadataColumn ?? "metadata",
    ).map((o) => ({
      id: `key:${kind.canonical}${o.value}`,
      kind: "field" as const,
      label: `${kind.canonical}${o.value}`,
      // The observed JSON type of the path (display-only — metadata filters
      // always lower to stringObject regardless). Paths seen with multiple
      // types carry no type hint; counts stay the fallback like other lists.
      detail: o.type ?? (o.count !== undefined ? String(o.count) : undefined),
      fieldId: keyText(o.value),
    }));
    return {
      title: SECTION_KEYS,
      options: rankFilter(options, `${kind.canonical}${rankKey}`),
    };
  }
  const numericColumn =
    kind.level === "trace"
      ? SCORE_COLUMNS.trace.numeric
      : SCORE_COLUMNS.observation.numeric;
  const categoricalColumn =
    kind.level === "trace"
      ? SCORE_COLUMNS.trace.categorical
      : SCORE_COLUMNS.observation.categorical;
  const booleanColumn =
    kind.level === "trace"
      ? SCORE_COLUMNS.trace.boolean
      : SCORE_COLUMNS.observation.boolean;
  const seen = new Map<string, string>();
  for (const o of observedValues(observed, numericColumn))
    seen.set(o.value, "numeric score");
  for (const o of observedValues(observed, categoricalColumn)) {
    seen.set(
      o.value,
      seen.has(o.value) ? "numeric + categorical score" : "categorical score",
    );
  }
  for (const o of observedValues(observed, booleanColumn)) {
    seen.set(
      o.value,
      seen.has(o.value)
        ? `${seen.get(o.value)} + boolean score`
        : "boolean score",
    );
  }
  // Level provenance for the ScoreTag on each option (LFE-10596): the
  // `traceScores.` namespace is trace-only by construction; `scores.` is
  // level-agnostic, so tag the level(s) the name actually exists at (from the
  // per-data-type `score_name_levels_*` payloads — absent levels mean no tag,
  // never a guess). One suggestion covers every data type the name has, so
  // its tags are the union across those type-scoped maps.
  const levelsOf = (
    name: string,
  ): readonly ("observation" | "trace")[] | undefined => {
    if (kind.level === "trace") return ["trace"];
    const levels = [
      ...observedValues(observed, `score_name_levels_numeric.${name}`),
      ...observedValues(observed, `score_name_levels_categorical.${name}`),
      ...observedValues(observed, `score_name_levels_boolean.${name}`),
    ]
      .map((o) => o.value)
      .filter((v) => v === "observation" || v === "trace") as (
      | "observation"
      | "trace"
    )[];
    const unique = Array.from(new Set(levels));
    return unique.length > 0 ? unique : undefined;
  };
  const options = [...seen.entries()].map(([name, detail]) => ({
    id: `key:${kind.canonical}${name}`,
    kind: "field" as const,
    label: `${kind.canonical}${name}`,
    detail,
    fieldId: keyText(name),
    scoreLevels: levelsOf(name),
  }));
  return {
    title: SECTION_SCORE_NAMES,
    options: rankFilter(options, `${kind.canonical}${rankKey}`),
  };
}

// ---- value-stage planning per resolved field kind ----

type ValueStageInput = {
  grouped: boolean;
  ref: FieldRef;
  typed: string;
  /** The typed value opens with a quote: on metadata it stays text. */
  quoted: boolean;
  valuePrefix: string;
  observed: ObservedOptions | undefined;
  /** Columns whose lazy fetch terminally errored — settle those to empty (not
   *  loading), per column, without blocking others. */
  erroredColumns?: ReadonlySet<string>;
  /** Whole-token span, for rewrites that replace the entire `key:value`. */
  tokenSpan: { from: number; to: number };
  /** The token carries a leading `-` (a negated filter). Scope rewrites must be
   *  suppressed: tokenSpan covers the `-`, so a rewrite would splice it away and
   *  silently flip `does not contain` → `contains` (the complement). */
  negated: boolean;
  registry: FieldRegistry;
};

const MISSING_VALUE_WORDS = ["null", "empty"] as const;

/** True when the typed value is empty, or the user is spelling "null" / "empty". */
function typedMeansMissing(typed: string): boolean {
  const query = typed.trim().toLowerCase();
  if (query.length === 0) return true;
  return (
    query.length >= 3 &&
    MISSING_VALUE_WORDS.some((word) => word.startsWith(query))
  );
}

/**
 * Opt-in rewrite from `<field>:null` / `<field>:empty` to the canonical
 * `-has:<field>`. Shown in the value list; committing the typed text is unchanged.
 */
function missingValueRewrite(
  field: { id: string; label: string; nullable?: boolean },
  typed: string,
  grouped: boolean,
  tokenSpan: { from: number; to: number },
  negated: boolean,
): CompletionOption[] {
  if (grouped || field.nullable !== true || !typedMeansMissing(typed))
    return [];
  // tokenSpan covers a leading `-`, so a negated token rewrites to has:
  // (the value is present) instead of splicing the dash into -has:.
  const absent = !negated;
  return [
    {
      id: `presence:${absent ? "empty" : "present"}:${field.id}`,
      kind: "pattern",
      label: absent
        ? `is empty (-has:${field.id})`
        : `is set (has:${field.id})`,
      detail: absent ? `${field.label} is missing` : `${field.label} is set`,
      insert: absent ? `-has:${field.id}` : `has:${field.id}`,
      replaceSpan: tokenSpan,
    },
  ];
}

function withMissingValue(
  sections: CompletionSection[],
  missing: CompletionOption[],
): CompletionSection[] {
  if (missing.length === 0) return sections;
  const presence = section(SECTION_PRESENCE, missing);
  // Lead only when nothing else matches. A matching value stays first so
  // Enter does not rewrite `traceName:emp` into -has:traceName.
  const hasValue = sections.some((item) =>
    item.options.some((option) => option.kind === "value"),
  );
  return hasValue ? [...sections, ...presence] : [...presence, ...sections];
}

/** Sections for the caret-in-value context, or null when free-form entry. */
function valueStageSections(input: ValueStageInput): {
  sections: CompletionSection[];
  loading: boolean;
  requestColumns?: readonly string[];
} | null {
  const {
    ref,
    typed,
    quoted,
    valuePrefix,
    observed,
    erroredColumns,
    tokenSpan,
    negated,
    registry,
  } = input;

  // A loadable option column is "pending" when its key is absent from the
  // observed map (lazy mode: requested but not yet streamed in). An empty list
  // ([]) means loaded-but-no-values, which is NOT loading. `observed` itself
  // being undefined is the initial bulk-load — everything is pending.
  // A column whose fetch terminally errored is never pending: it settles to the
  // empty state (no loading row, no further request) exactly like the sidebar
  // facet — but PER COLUMN, so a different column can still load on demand.
  const columnPending = (column: string): boolean =>
    !erroredColumns?.has(column) &&
    (observed === undefined || !(column in observed));

  // An operator prefix was already typed: the rest is free-form entry.
  const metadataPresence: CompletionOption[] =
    ref.type === "metadata"
      ? [
          {
            id: "presence:set",
            kind: "pattern",
            label: "is set",
            insert: `has:${canonicalKey(ref)}`,
            replaceSpan: tokenSpan,
          },
          {
            id: "presence:missing",
            kind: "pattern",
            label: "is not set",
            insert: `-has:${canonicalKey(ref)}`,
            replaceSpan: tokenSpan,
          },
        ]
      : [];
  if (valuePrefix.length > 0)
    return metadataPresence.length > 0
      ? {
          sections: section(SECTION_PRESENCE, metadataPresence),
          loading: false,
        }
      : null;

  switch (ref.type) {
    case "searchScope":
      return typed.length > 0 && !negated
        ? {
            sections: section(
              SECTION_SEARCH_IN,
              scopeSwitchOptions(ref.id, typed, tokenSpan, registry),
            ),
            loading: false,
          }
        : null;
    case "pseudo": {
      if (ref.id === "in") return null;
      const all = registry.nullableFields().map((f) => ({
        id: `value:${f.id}`,
        kind: "value" as const,
        label: f.id,
        detail: f.description,
        value: f.id,
      }));
      const metadataRoots = Object.entries(registry.metadataNamespaces ?? {});
      if (registry.metadata) metadataRoots.unshift(["metadata", "metadata"]);
      for (const [namespace, column] of metadataRoots) {
        for (const option of observedValues(observed, column)) {
          const path = `${namespace}.${quoteIfNeeded(option.value)}`;
          all.push({
            id: `value:${path}`,
            kind: "value",
            label: path,
            detail: "Metadata key presence",
            value: path,
          });
        }
      }
      return {
        sections: section(SECTION_VALUES, valueOptions(all, typed)),
        loading: false,
      };
    }

    case "metadata": {
      if (observed === undefined)
        return {
          sections: section(SECTION_PRESENCE, metadataPresence),
          loading: true,
        };
      const all = observedValues(
        observed,
        `${ref.column ?? "metadata"}.${ref.key}`,
      ).map((o) => ({
        id: `value:${o.value}`,
        kind: "value" as const,
        label: o.value,
        detail: o.count !== undefined ? String(o.count) : undefined,
        value: o.value,
        insert: serializeOperand(o.value, quoted),
      }));
      const values = valueOptions(all, typed);
      const ops =
        typed.length > 0
          ? metadataMatchOperatorOptions(typed, quoted, negated)
          : [];
      return {
        sections: [
          ...section(SECTION_VALUES, values),
          ...section(SECTION_MATCH_OPS, ops),
          ...section(SECTION_PRESENCE, metadataPresence),
        ],
        loading: false,
      };
    }

    case "keyedOptions": {
      const displayMap =
        registry.keyedOptionMaps?.[ref.column]?.[ref.key]
          ?.displayValueByFilterValue;
      const all = observedValues(observed, `${ref.column}.${ref.key}`).map(
        (o) => {
          const display = displayMap?.get(o.value) ?? o.value;
          return {
            id: `value:${o.value}`,
            kind: "value" as const,
            label: display,
            value: display,
          };
        },
      );
      return all.length > 0
        ? {
            sections: section(SECTION_VALUES, valueOptions(all, typed)),
            loading: false,
          }
        : null;
    }

    case "scores": {
      const numericColumn =
        ref.level === "trace"
          ? SCORE_COLUMNS.trace.numeric
          : SCORE_COLUMNS.observation.numeric;
      const categoricalColumn =
        ref.level === "trace"
          ? SCORE_COLUMNS.trace.categorical
          : SCORE_COLUMNS.observation.categorical;
      const booleanColumn =
        ref.level === "trace"
          ? SCORE_COLUMNS.trace.boolean
          : SCORE_COLUMNS.observation.boolean;
      // Routing a `scores.<name>:` value needs all three score-name columns;
      // request and show a loading row while any is still streaming in.
      if (
        columnPending(numericColumn) ||
        columnPending(categoricalColumn) ||
        columnPending(booleanColumn)
      ) {
        return {
          sections: [],
          loading: true,
          requestColumns: [numericColumn, categoricalColumn, booleanColumn],
        };
      }
      // Quoted for the example shown in the compare-op tooltip — a spaced score
      // name must read as `scores."Rouge Score":>0.8`, not the unparsable bare
      // form. (The data lookups above use the unquoted column names.)
      const path =
        ref.level === "trace"
          ? `traceScores.${quoteIfNeeded(ref.key)}`
          : `scores.${quoteIfNeeded(ref.key)}`;
      const isNumeric = observedValues(observed, numericColumn).some(
        (o) => o.value === ref.key,
      );
      const isBoolean = observedValues(observed, booleanColumn).some(
        (o) => o.value === ref.key,
      );
      const categories = observedValues(
        observed,
        `${categoricalColumn}.${ref.key}`,
      );
      const sections: CompletionSection[] = [];
      if (isBoolean) {
        const all = [
          {
            id: "value:true",
            kind: "value" as const,
            label: "true",
            value: "true",
          },
          {
            id: "value:false",
            kind: "value" as const,
            label: "false",
            value: "false",
          },
        ];
        sections.push(...section(SECTION_VALUES, valueOptions(all, typed)));
      }
      if (categories.length > 0) {
        const all = categories.map((o) => ({
          id: `value:${o.value}`,
          kind: "value" as const,
          label: o.value,
          detail: o.count !== undefined ? String(o.count) : undefined,
          value: o.value,
        }));
        sections.push(...section(SECTION_VALUES, valueOptions(all, typed)));
      }
      if (
        !isBoolean &&
        (isNumeric || categories.length === 0) &&
        typed.length === 0
      ) {
        sections.push(
          ...section(
            SECTION_COMPARE_OPS,
            numberOperatorOptions(path, undefined, "0.8"),
          ),
        );
      }
      if (sections.length === 0) return null;
      return { sections, loading: false };
    }

    case "field": {
      const f = ref.field;
      if (f.kind === "boolean") {
        const all = [
          {
            id: "value:true",
            kind: "value" as const,
            label: "true",
            value: "true",
          },
          {
            id: "value:false",
            kind: "value" as const,
            label: "false",
            value: "false",
          },
        ];
        return {
          sections: section(
            SECTION_VALUES,
            valueOptions(
              all.filter(
                (option) =>
                  !f.knownValues || f.knownValues.includes(option.value),
              ),
              typed,
            ),
          ),
          loading: false,
        };
      }
      if (f.kind === "number") {
        const missing = missingValueRewrite(
          f,
          typed,
          input.grouped,
          tokenSpan,
          negated,
        );
        if (typed.length > 0) {
          return missing.length > 0
            ? { sections: section(SECTION_PRESENCE, missing), loading: false }
            : null; // free numeric entry
        }
        const example = NUMERIC_EXAMPLE[f.id] ?? "10";
        return {
          sections: withMissingValue(
            section(
              SECTION_COMPARE_OPS,
              numberOperatorOptions(f.id, f.unit, example),
            ),
            missing,
          ),
          loading: false,
        };
      }
      if (f.kind === "datetime") {
        const missing = missingValueRewrite(
          f,
          typed,
          input.grouped,
          tokenSpan,
          negated,
        );
        if (typed.length > 0) {
          return missing.length > 0
            ? { sections: section(SECTION_PRESENCE, missing), loading: false }
            : null;
        }
        return {
          sections: withMissingValue(
            section(SECTION_COMPARE_OPS, datetimeOperatorOptions(f.id)),
            missing,
          ),
          loading: false,
        };
      }
      // text. A pure textSearch field (input/output) has no value list; an
      // observed-value picker is offered only when `suggestObservedValues` is
      // set (id/name), which fall through to the picker branch below.
      if (f.syncMode === "textSearch" && !f.suggestObservedValues) {
        // No enumerable values. Once a value is typed, offer glob/exact
        // refinements that wrap it (bare value already means contains).
        const missing = missingValueRewrite(
          f,
          typed,
          input.grouped,
          tokenSpan,
          negated,
        );
        if (typed.length === 0) return null;
        // input:/output: are full-text scopes too, so also offer switching the
        // whole token to the other scope. NOT when negated: tokenSpan covers the
        // leading `-`, so the rewrite would drop it and flip the filter to its
        // complement (mirrors the free-text → scope path, gated on !negated).
        const scopeSwitches =
          !negated && (f.id === "input" || f.id === "output")
            ? scopeSwitchOptions(f.id, typed, tokenSpan, registry)
            : [];
        return {
          sections: withMissingValue(
            [
              ...section(
                SECTION_MATCH_OPS,
                // Pure textSearch (input/output): negated exact is representable
                // and distinct from the bare contains, so offer it.
                matchOperatorOptions(typed, negated, true),
              ),
              ...section(SECTION_SEARCH_IN, scopeSwitches),
            ],
            missing,
          ),
          loading: false,
        };
      }
      // Observed-value picker: exactOption/arrayOption fields, plus textSearch
      // fields flagged `suggestObservedValues` (id/name — they search as
      // substring but still suggest existing values).
      // Lazy mode: an option-backed field (exactOption/arrayOption) whose values
      // have not loaded yet shows a loading row and requests its column, unless
      // the typed text already matches its closed enum — those values are known
      // without the facet. Its `id` IS the filter-options column id. textSearch
      // fields (id/name) are not lazily loaded — `name` is eager and `id` has no
      // server option list — so they fall through to the picker, which is empty
      // when nothing is observed.
      const isOptionColumn =
        f.syncMode === "exactOption" || f.syncMode === "arrayOption";
      const columnIsPending = isOptionColumn && columnPending(f.id);
      if (columnIsPending && typed.length === 0) {
        return { sections: [], loading: true, requestColumns: [f.id] };
      }
      if (observed === undefined && !columnIsPending) {
        return { sections: [], loading: true };
      }
      const observedList =
        observed === undefined ? [] : observedValues(observed, f.id);
      const known = knownValueOptions(
        f,
        typed,
        new Set(observedList.map((option) => option.value)),
        input.grouped,
      );
      const missing = missingValueRewrite(
        f,
        typed,
        input.grouped,
        tokenSpan,
        negated,
      );
      if (columnIsPending && known.length === 0) {
        // "null" / "empty" can rewrite before facet values arrive. Keep the
        // column request so the real values load beside that rewrite.
        if (missing.length > 0 && typed.trim().length > 0) {
          return {
            sections: section(SECTION_PRESENCE, missing),
            loading: true,
            requestColumns: [f.id],
          };
        }
        return { sections: [], loading: true, requestColumns: [f.id] };
      }
      const all = [
        ...observedList.map((o) => ({
          id: `value:${o.value}`,
          kind: "value" as const,
          label: o.value,
          detail: o.count !== undefined ? String(o.count) : undefined,
          value: o.value,
          insert:
            f.exactSuggestions && !input.grouped
              ? `=${serializeValue(o.value)}`
              : undefined,
        })),
        ...known,
      ];
      const values = valueOptions(all, typed);
      // Array fields reject match operators — operatorIssue routes them to
      // value/any-of/all-of groups — so don't suggest them. For other option
      // fields, once a value is typed offer glob/exact refinements that wrap it.
      // Under negation only contains is offered for option fields (bare negated
      // value already IS exact none-of), but textSearch fields with observed
      // values (id/name) also offer exact (`-name:=v` -> none-of, distinct from
      // the substring `-name:v`).
      const ops =
        typed.length > 0 && f.syncMode !== "arrayOption"
          ? matchOperatorOptions(typed, negated, f.syncMode === "textSearch")
          : [];
      const valueSections = [
        ...section(SECTION_VALUES, values),
        ...section(SECTION_MATCH_OPS, ops),
      ];
      if (values.length + ops.length + missing.length === 0) return null;
      return {
        sections: withMissingValue(valueSections, missing),
        loading: false,
        ...(columnIsPending ? { requestColumns: [f.id] } : {}),
      };
    }
  }
}

/**
 * Strip surrounding quotes from a value token so it matches observed values.
 * A closed pair (`"My Tag"`) unescapes `\"`/`\\` like the parser's unquote; a
 * lone leading quote (mid-typing, no closing quote yet) is just stripped.
 * Stripping only the leading quote left a stray trailing one, so quoted values
 * matched nothing and the value-stage popover vanished on switch.
 */
function stripValueQuotes(raw: string): string {
  return raw.length >= 2 && raw.startsWith('"') && raw.endsWith('"')
    ? raw.slice(1, -1).replace(/\\(["\\])/g, "$1")
    : raw.replace(/^"/, "");
}

function groupedValueSegment(
  valuePart: string,
  relValuePos: number,
  valueStart: number,
): {
  from: number;
  to: number;
  typed: string;
  quoted: boolean;
  completeGroup: boolean;
} | null {
  if (!valuePart.startsWith("(") || relValuePos <= 0) return null;
  const close = indexOfOutsideQuotes(valuePart, ")");
  const groupEnd = close === -1 ? valuePart.length : close;
  if (relValuePos > groupEnd) return null;

  const inner = valuePart.slice(1, groupEnd);
  const innerCaret = Math.max(0, Math.min(relValuePos - 1, inner.length));
  let fromInner = 0;
  let toInner = inner.length;

  for (const token of lexTokens(inner)) {
    if (token.type !== "term" || groupedValueSeparator(token.raw) === null)
      continue;
    if (token.span.to <= innerCaret) {
      fromInner = token.span.to;
      continue;
    }
    if (token.span.from >= innerCaret) {
      toInner = token.span.from;
      break;
    }
  }

  while (fromInner < toInner && /\s/.test(inner[fromInner]!)) fromInner++;
  while (toInner > fromInner && /\s/.test(inner[toInner - 1]!)) toInner--;

  const segment = inner.slice(fromInner, toInner);
  return {
    from: valueStart + 1 + fromInner,
    to: valueStart + 1 + toInner,
    typed: stripValueQuotes(segment),
    quoted: segment.startsWith('"'),
    completeGroup: close !== -1,
  };
}

export type InputCompletionContext = {
  /** Active input text (the token(s) being typed). */
  input: string;
  /** Caret offset within `input`. */
  caret: number;
  /** Observed facet values; undefined = still loading. */
  observed: ObservedOptions | undefined;
  /**
   * Columns whose lazy filter-options fetch terminally errored. For those the
   * planner suppresses the "Loading values…" row and the on-demand request, so a
   * failed fetch settles to the empty state (matching the sidebar's per-column
   * skeleton) instead of pinning loading forever with no auto-retry — but PER
   * COLUMN, so an unrelated column can still load on demand.
   */
  erroredColumns?: ReadonlySet<string>;
  recents: string[];
  /** Complete queries supplied by a host view, shown at every blank top-level
   * term. Picking one replaces the full draft. */
  presetSections?: QueryPresetSection[];
  /** Full committed/draft query text (recents identical to it are hidden). */
  currentQueryText: string;
};

// The contiguous free-text run containing `caret` — the same block the composer
// coalesces visually. A scope rewrite (input:/output:) wraps this WHOLE run, not
// just the token under the caret, so picking it on a multi-word block produces
// `input:"abc abc abc"` rather than an `input:abc` that strands the rest as free
// text. Returns null when the caret isn't on a bare free-text word.
function freeTextRun(
  input: string,
  caret: number,
): { from: number; to: number; text: string } | null {
  // A bare token (no `:`) is free text regardless of whether it collides with a
  // field alias — the parser (parseTermNode) and composer (coalesceFreeText)
  // both treat `tags`/`env`/… as text, so the run must too. Without this, a run
  // like `tags hello` stops expanding at `tags`, the scope rewrite wraps only
  // `hello`, and picking `input:hello` would strand `tags` as separate free text.
  // `and` / `or` / `not` break the run in any case, using the same neighbour
  // rule as the parser: a non-uppercase `and` between plain words stays in the
  // phrase (`terms and conditions`).
  const tokens = lexTokens(input);
  const isFreeText = (index: number) => {
    const token = tokens[index];
    if (token?.type !== "term") return false;
    if (
      token.raw.startsWith("-") ||
      indexOfOutsideQuotes(token.raw, ":") !== -1
    ) {
      return false;
    }
    return (
      isBooleanOperatorToken(token.raw, {
        prev: tokens[index - 1] ?? null,
        next: tokens[index + 1] ?? null,
      }) === null
    );
  };
  const idx = tokens.findIndex(
    (token) =>
      token.type === "term" &&
      caret >= token.span.from &&
      caret <= token.span.to,
  );
  if (idx === -1 || !isFreeText(idx)) return null;
  // Expand over adjacent free-text terms separated only by whitespace (a paren
  // or any other token between two words breaks the run).
  let lo = idx;
  let hi = idx;
  const gapIsBlank = (a: number, b: number) => input.slice(a, b).trim() === "";
  while (
    lo > 0 &&
    isFreeText(lo - 1) &&
    gapIsBlank(tokens[lo - 1]!.span.to, tokens[lo]!.span.from)
  )
    lo--;
  while (
    hi < tokens.length - 1 &&
    isFreeText(hi + 1) &&
    gapIsBlank(tokens[hi]!.span.to, tokens[hi + 1]!.span.from)
  )
    hi++;
  const from = tokens[lo]!.span.from;
  const to = tokens[hi]!.span.to;
  // `text` is the LOGICAL phrase: each term unquoted and joined by single
  // spaces — NOT the raw slice. So a run that already mixes a quoted phrase with
  // bare words (`"abc abc" abc`) reconstructs to `abc abc abc`, and the scope
  // rewrite re-serializes it as ONE clean `"abc abc abc"` instead of compounding
  // escaped quotes (`"abc abc\" abc"`). `from`/`to` stay the raw span so the
  // pick replaces the whole run, original quotes and all.
  const text = tokens
    .slice(lo, hi + 1)
    .flatMap((token) =>
      token.type === "term" ? [stripValueQuotes(token.raw)] : [],
    )
    .join(" ");
  return { from, to, text };
}

// The full-text scopes the bar can switch a value between. `default` is bare
// free text (ids, names, input & output); input:/output: are the scoped forms.
type FullTextScope = string;

// Switch options that move a full-text value between scopes, carrying the value
// and replacing the WHOLE token/run (replaceSpan). Used in both directions:
// forward (bare text → input:/output:) and back/between (input:/output: → each
// other or default). `value` is the raw (unquoted) text; it's serialized so a
// multi-word phrase stays one token.
//
// `keepCurrentFirst` keeps the current scope in the list, listed first, instead
// of excluding it: for bare free text it surfaces the typed text itself as an
// explicit "this is the default-scope search" option (the anchor) ahead of the
// input:/output: rewrites. Value-stage switches leave it off, so an `input:`
// value never offers a no-op switch back to `input:`.
//
// The scoped forms are offered only where the registry actually resolves them.
// Users narrows the events catalog to what its grouped query can answer, and
// `input:` is not in it — offering the rewrite there would hand the user a
// token the parser rejects. With nothing left to switch to, the anchor alone is
// noise, so the section drops out entirely.
function scopeSwitchOptions(
  current: FullTextScope,
  value: string,
  span: { from: number; to: number },
  registry: FieldRegistry,
  opts?: { keepCurrentFirst?: boolean },
): CompletionOption[] {
  const v = serializeValue(value);
  const allDefs: { scope: FullTextScope; insert: string; detail: string }[] = [
    ...suggestedSearchScopes(registry).map(([scope, definition]) => ({
      scope,
      insert: `${scope}:${v}`,
      detail: definition.description,
    })),
    {
      scope: "input",
      insert: `input:${v}`,
      detail: "search only the input payload",
    },
    {
      scope: "output",
      insert: `output:${v}`,
      detail: "search only the output payload",
    },
    {
      scope: "default",
      insert: v,
      detail: registry.freeTextScopeLabel
        ? `default: ${registry.freeTextScopeLabel}`
        : "default full-text search",
    },
  ];
  const defs = allDefs.filter(
    (d, index) =>
      allDefs.findIndex((candidate) => candidate.scope === d.scope) === index &&
      (d.scope === "default" ||
        registry.resolveField(d.scope)?.type === "field" ||
        registry.resolveField(d.scope)?.type === "searchScope"),
  );
  const alternatives = defs.filter((d) => d.scope !== current);
  if (alternatives.length === 0) return [];
  const ordered = opts?.keepCurrentFirst
    ? [...defs.filter((d) => d.scope === current), ...alternatives]
    : alternatives;
  return ordered.map((d) => ({
    id: `scope:${d.scope}`,
    kind: "pattern" as const,
    label: d.insert,
    detail: d.detail,
    insert: d.insert,
    replaceSpan: span,
  }));
}

function filterAt(node: ASTNode | null, caret: number): FilterNode | null {
  if (!node) return null;
  if (node.kind === "not") return filterAt(node.child, caret);
  if (node.kind === "and" || node.kind === "or") {
    for (const child of node.children) {
      const found = filterAt(child, caret);
      if (found) return found;
    }
    return null;
  }
  return node.kind === "filter" &&
    node.span &&
    caret >= node.span.from &&
    caret <= node.span.to
    ? node
    : null;
}

// AND siblings are independent; NOT and OR must be validated as a whole.
function completionContext(node: ASTNode, edited: Span): ASTNode | null {
  if (node.kind === "and" || node.kind === "or") {
    const children = node.children.flatMap((child) => {
      const context = completionContext(child, edited);
      return context ? [context] : [];
    });
    if (children.length === 0) return null;
    if (node.kind === "or") return node;
    return { ...node, children };
  }
  if (node.kind === "not") {
    return completionContext(node.child, edited) ? node : null;
  }
  const span = node.parenSpan ?? node.span;
  if (!span || span.from >= edited.to || edited.from >= span.to) return null;
  return node;
}

function completionHasErrors(
  input: string,
  edited: Span,
  registry: FieldRegistry,
) {
  const parsed = parse(input, registry);
  const context = parsed.ast ? completionContext(parsed.ast, edited) : null;
  // Host schema errors can span the whole query, so scope semantic validation
  // before collecting diagnostics rather than filtering whole-query errors.
  const diagnostics = [
    ...parsed.diagnostics,
    ...semanticDiagnostics(context, input.length, undefined, registry),
  ];
  return diagnostics.some(
    (diagnostic) =>
      diagnostic.severity === "error" &&
      diagnostic.from < edited.to &&
      edited.from < diagnostic.to,
  );
}

/** A value the field accepts, so a probe fails only on the field's own limits. */
function probeValue(field: FieldDef): string {
  if (field.kind === "boolean") return "true";
  if (field.kind === "number") return ">1";
  if (field.kind === "datetime") return ">2026-01-01";
  return field.syncMode === "arrayOption" ? "example" : "=example";
}

function restrictCompletions(
  plan: CompletionPlan,
  ctx: InputCompletionContext,
  registry: FieldRegistry,
): CompletionPlan {
  // Validate the splice so NOT and grouped values retain their context, but
  // unrelated invalid terms must not suppress suggestions for the edited term.
  const restricted =
    registry.allowPresence === false ||
    registry.fields.some(
      (field) =>
        field.operators || field.negatedOperators || field.exactSuggestions,
    );
  if (!restricted) return plan;
  return {
    ...plan,
    sections: plan.sections.flatMap((section) => {
      const options = section.options.filter((option) => {
        if (option.kind === "recent" || option.kind === "preset")
          return validateQuery(option.query, undefined, registry).valid;
        if (option.kind === "operator") return true;
        const edit = applyPick(option, ctx.input, plan);
        if (option.kind === "field") {
          const ref = registry.resolveField(option.fieldId);
          if (ref?.type !== "field") return true;
          const term = termAt(edit.next, edit.caret);
          if (!term) return false;
          const colon = indexOfOutsideQuotes(term.raw, ":");
          if (colon === -1) return false;
          const value = probeValue(ref.field);
          const probe =
            edit.next.slice(0, term.from + colon + 1) +
            value +
            edit.next.slice(term.to);
          return !completionHasErrors(
            probe,
            { from: term.from, to: term.from + colon + 1 + value.length },
            registry,
          );
        }
        if (option.kind === "pattern" && option.requiresInput) return true;
        const replaced =
          option.kind === "pattern" && option.replaceSpan
            ? option.replaceSpan
            : plan;
        return !completionHasErrors(
          edit.next,
          {
            from: replaced.from,
            to: replaced.to + edit.next.length - ctx.input.length,
          },
          registry,
        );
      });
      return options.length > 0 ? [{ ...section, options }] : [];
    }),
  };
}

/** Field picks show the default scope immediately, including unfinished filters. */
export function planInputCompletions(
  ctx: InputCompletionContext,
  registry: FieldRegistry = EVENTS_FIELD_REGISTRY,
): CompletionPlan | null {
  const targetedPlan = planTargetedInputCompletions(ctx, registry);
  if (!targetedPlan) return null;
  const plan = restrictCompletions(targetedPlan, ctx, registry);
  const capability = registry.targeting;
  if (!capability) return plan;
  const term = termAt(ctx.input, ctx.caret);
  const raw = term?.raw.replace(/^-/, "") ?? "";
  if (
    readTargetPrefix(raw, registry) ||
    filterAt(parse(ctx.input, registry).ast, ctx.caret)?.target
  )
    return plan;
  const target = capability.targets.find(
    (entry) => entry.id === capability.defaultTarget,
  );
  if (!target) return plan;
  const prefix = serializeTarget(targetReference(target));
  return {
    ...plan,
    sections: plan.sections.map((section) => ({
      ...section,
      options: section.options.map((option) => {
        if (option.kind !== "field") return option;
        const ref = registry.resolveField(
          option.fieldId.endsWith(".")
            ? `${option.fieldId}key`
            : option.fieldId,
        );
        return ref && capability.supports(ref)
          ? { ...option, fieldId: `${prefix}${option.fieldId}` }
          : option;
      }),
    })),
  };
}

/** Targets augment the existing field/value planner; both edit the same condition. */
function planTargetedInputCompletions(
  ctx: InputCompletionContext,
  registry: FieldRegistry = EVENTS_FIELD_REGISTRY,
): CompletionPlan | null {
  const capability = registry.targeting;
  if (!capability) return planUnscopedInputCompletions(ctx, registry);
  const term = termAt(ctx.input, ctx.caret);
  if (!term) return planUnscopedInputCompletions(ctx, registry);
  const condition = filterAt(parse(ctx.input, registry).ast, ctx.caret);
  const negated = term.raw.startsWith("-");
  const bodyFrom = term.from + (negated ? 1 : 0);
  const prefix = readTargetPrefix(
    negated ? term.raw.slice(1) : term.raw,
    registry,
  );
  if (!prefix && (!condition || !supportsFilterTarget(condition, registry))) {
    return planUnscopedInputCompletions(ctx, registry);
  }
  const resolved = condition
    ? resolveFilterTarget(condition, registry)
    : undefined;
  const reference = condition?.target ?? prefix?.target;
  const targetId =
    resolved && "id" in resolved
      ? resolved.id
      : (capability.targets.find(
          (target) =>
            reference &&
            target.label === reference.value &&
            Boolean(target.keyword) === (reference.kind === "keyword"),
        )?.id ?? capability.defaultTarget);
  const insideTarget = prefix && ctx.caret < bodyFrom + prefix.length;
  let plan: CompletionPlan | null = null;
  if (!insideTarget && !prefix?.incomplete && !term.raw.startsWith("@")) {
    const length = prefix?.length ?? 0;
    const unscoped = {
      ...ctx,
      input: ctx.input.slice(0, bodyFrom) + ctx.input.slice(bodyFrom + length),
      caret: Math.max(bodyFrom, ctx.caret - length),
    };
    plan = planUnscopedInputCompletions(unscoped, registry);
    if (plan && length) {
      const shift = (position: number) =>
        position >= bodyFrom ? position + length : position;
      plan = {
        ...plan,
        from: shift(plan.from),
        to: shift(plan.to),
        sections: plan.sections.map((section) => ({
          ...section,
          options: section.options.map((option) => {
            if (option.kind !== "pattern" || !option.replaceSpan) return option;
            const replacesTerm =
              option.replaceSpan.from === term.from &&
              option.replaceSpan.to === term.to - length;
            if (replacesTerm) {
              const targetText = ctx.input.slice(bodyFrom, bodyFrom + length);
              const insert = option.insert.startsWith("-")
                ? `-${targetText}${option.insert.slice(1)}`
                : `${targetText}${option.insert}`;
              return {
                ...option,
                insert,
                replaceSpan: { from: term.from, to: term.to },
              };
            }
            return {
              ...option,
              replaceSpan: {
                from: shift(option.replaceSpan.from),
                to: shift(option.replaceSpan.to),
              },
            };
          }),
        })),
      };
    }
  }
  const span = condition?.span ?? { from: bodyFrom, to: term.to };
  let fieldText = ctx.input.slice(span.from, span.to);
  if (condition?.target?.span) {
    const targetSpan = condition.target.span;
    fieldText = (
      ctx.input.slice(span.from, targetSpan.from) +
      ctx.input.slice(targetSpan.to, span.to)
    ).trimEnd();
  } else if (prefix) {
    fieldText = fieldText.slice(prefix.length);
  }
  const partialName = prefix?.incomplete
    ? prefix.target.value.toLowerCase()
    : "";
  const options: CompletionOption[] = capability.targets
    .filter(
      (target) =>
        target.keyword || target.label.toLowerCase().includes(partialName),
    )
    .map((target) => ({
      id: `target:${target.id}`,
      kind: "pattern",
      label: target.displayLabel ?? target.label,
      textClassName: target.textClassName,
      detail: target.id === targetId ? "Current experiment scope" : undefined,
      insert: `${serializeTarget(targetReference(target))}${fieldText}`,
      requiresInput: indexOfOutsideQuotes(fieldText, ":") === -1,
      replaceSpan: span,
    }));
  return {
    ...(plan ?? {
      stage: "field",
      from: span.from,
      to: span.to,
      sections: [],
      loading: false,
    }),
    sections: plan?.autoHighlight
      ? [...plan.sections, { title: "Experiment", options }]
      : [{ title: "Experiment", options }, ...(plan?.sections ?? [])],
    autoHighlight: plan?.autoHighlight ?? false,
  };
}

/**
 * The completion plan for the caret context, or null when nothing matches.
 * The plan is a pure function of (text, caret, data) — never of HOW the
 * popover was opened. An empty term (empty bar, trailing blank, after an
 * operator, after delete-to-empty) always plans the empty stage; a key
 * position plans fields; a value position plans values.
 */
function planUnscopedInputCompletions(
  ctx: InputCompletionContext,
  registry: FieldRegistry = EVENTS_FIELD_REGISTRY,
): CompletionPlan | null {
  const { input, caret } = ctx;

  const term = termAt(input, caret);
  const start = term?.from ?? caret;
  const token = term?.raw ?? "";

  const negated = token.startsWith("-");
  const tokenBody = negated ? token.slice(1) : token;
  const bodyStart = start + (negated ? 1 : 0);
  const colon = indexOfOutsideQuotes(tokenBody, ":");
  const relPos = caret - bodyStart;

  if (colon === -1 || relPos <= colon) {
    // Key / keyword stage (also the key part of an existing filter).
    const to = colon === -1 ? (term?.to ?? caret) : bodyStart + colon;

    if (token.length === 0) {
      // Empty-term state: ready-to-run query suggestions first, then fields,
      // recents last — operators and patterns are noise here.
      return {
        stage: "empty",
        from: bodyStart,
        to,
        loading: false,
        sections: [
          ...queryPresetSections(
            ctx.presetSections ?? [],
            ctx.currentQueryText,
          ),
          ...section(
            SECTION_SUGGESTIONS,
            querySuggestionOptions(ctx.observed, registry),
          ),
          ...section(
            SECTION_FIELDS,
            fieldOptions(registry, true, ctx.observed),
          ),
          ...section(
            SECTION_RECENT,
            registry.recentSearches
              ? recentOptions(ctx.recents, ctx.currentQueryText, registry)
              : [],
          ),
        ],
      };
    }

    // Inside an existing filter, rank against the key part only — the caret
    // is in the key, so "level:ERROR" suggests fields matching "level".
    const keyPart = colon === -1 ? tokenBody : tokenBody.slice(0, colon);

    // Dot paths (metadata./scores./traceScores.) suggest observed keys.
    const path = pathKindOf(keyPart, registry);
    if (path !== null) {
      // Score-name suggestions need all three score-name columns; request and
      // show a loading row while they stream in (lazy mode). Metadata keys are
      // not server-enumerated — they come from the client-side observed-metadata
      // map (lib/metadata-paths.ts) — so there is nothing to request there.
      if (path.kind.canonical !== "metadata." && !path.kind.metadataColumn) {
        const scoreColumns =
          path.kind.level === "trace"
            ? SCORE_COLUMNS.trace
            : SCORE_COLUMNS.observation;
        const scoreNameColumns = [
          scoreColumns.numeric,
          scoreColumns.categorical,
          scoreColumns.boolean,
        ];
        const scorePending = (column: string): boolean =>
          !ctx.erroredColumns?.has(column) &&
          (ctx.observed === undefined || !(column in ctx.observed));
        if (scoreNameColumns.some(scorePending)) {
          return {
            stage: "field",
            from: bodyStart,
            to,
            loading: true,
            sections: [],
            requestColumns: scoreNameColumns,
          };
        }
      }
      const { title, options } = keyPathOptions(
        path.kind,
        path.typedKey,
        ctx.observed,
      );
      if (options.length === 0 && ctx.observed === undefined) {
        return {
          stage: "field",
          from: bodyStart,
          to,
          loading: true,
          sections: [],
        };
      }
      if (options.length === 0) return null;
      return {
        stage: "field",
        from: bodyStart,
        to,
        loading: false,
        autoHighlight: path.typedKey.length > 0,
        sections: [{ title, options }],
      };
    }

    const resolvedKey = colon === -1 ? null : registry.resolveField(keyPart);
    // The COMPLETE key of an existing filter is a switcher (like a complete
    // value): offer every field, current one first, and leave Enter unarmed.
    // A partial key prefix-filters and arms Enter-to-complete — and a bare word
    // that EXACTLY names a field (id or alias) always surfaces that field
    // first: an alias need not be a substring of its field id (`ttft` →
    // timeToFirstToken, `model` → providedModelName), so label ranking alone
    // can bury or drop the very field the user named while the exact match
    // arms Enter — which must pick IT, not whatever happened to rank first.
    const allFields = fieldOptions(registry, true, ctx.observed);
    const fields =
      resolvedKey !== null
        ? hoistFieldOption(
            allFields,
            resolvedKey.type === "field" ? resolvedKey.field.id : keyPart,
          )
        : (() => {
            const ranked = rankFilter(allFields, keyPart);
            const exact = registry.resolveField(keyPart);
            const exactId = (() => {
              if (exact?.type === "field") {
                return exact.field.id;
              }
              if (exact?.type === "pseudo" || exact?.type === "searchScope") {
                return exact.id;
              }
              return null;
            })();
            return exactId === null
              ? ranked
              : hoistFieldOption(ranked, exactId, allFields);
          })();
    const presence =
      colon === -1 ? presenceOptions(keyPart, registry, negated, fields) : [];
    const operators =
      colon === -1 ? rankFilter(OPERATOR_OPTIONS, tokenBody) : [];
    const patterns =
      colon === -1 && registry.allowFreeText
        ? rankFilter(PATTERN_OPTIONS, tokenBody).filter(
            // The term already starts with `-`; the negation pattern carries
            // its own `-`, so suggesting it would splice `--environment:`.
            (p) => !(negated && p.id === "pat:negation"),
          )
        : [];
    // Free-text guidance: a bare word (or a coalesced multi-word run) can become
    // a scoped full-text search. The rewrite wraps the WHOLE run — so it scopes
    // the block the user sees, not one word — and quotes via serializeValue so a
    // multi-word phrase stays one token. Strip any quotes the user already typed
    // (`"hello world"`) first, mirroring the value-stage path, so serializeValue
    // re-quotes once instead of emitting a doubly-quoted `input:"\"…\""`.
    const run =
      colon === -1 && !negated
        ? freeTextRun(ctx.currentQueryText, caret)
        : null;
    // A view with no full-text lane offers the one rewrite it does support, so
    // the bare-word canonicalization is visible BEFORE Enter, not after it.
    const defaultTextRewrite: CompletionOption[] =
      run !== null && !registry.allowFreeText && registry.defaultTextField
        ? (() => {
            const ref = registry.resolveField(registry.defaultTextField);
            if (ref?.type !== "field") return [];
            const insert = `${ref.field.id}:${serializeValue(run.text)}`;
            return [
              {
                id: "scope:defaultTextField",
                kind: "pattern" as const,
                label: insert,
                detail: `${ref.field.label.toLowerCase()} contains "${run.text}"`,
                insert,
                replaceSpan: { from: run.from, to: run.to },
              },
            ];
          })()
        : [];
    const searchScopes: CompletionOption[] =
      run !== null && registry.allowFreeText
        ? scopeSwitchOptions(
            "default",
            // run.text is already the logical (unquoted) phrase; serializeValue
            // re-quotes it once.
            run.text,
            { from: run.from, to: run.to },
            registry,
            // Surface the typed text itself (default scope) as the first option,
            // ahead of the input:/output: rewrites.
            { keepCurrentFirst: true },
          )
        : [];
    // Contextual facet matches share the run gate (and its span) with the scope
    // switches: both rewrite the whole free-text block the user sees, and the
    // gate already excludes negated terms and existing `key:` tokens.
    // The default-text rewrite IS a matching filter (`id:chat`), not a full-text
    // scope, so it joins that section after the observed-value matches.
    const valueMatches =
      run !== null
        ? matchingFilterOptions(
            run.text,
            ctx.observed,
            { from: run.from, to: run.to },
            registry,
          )
        : { options: [], matchedClosedEnum: false };
    const matchingFilters: CompletionOption[] = [
      ...valueMatches.options,
      ...defaultTextRewrite,
    ];
    // Facet values that are not a closed enum can still arrive. Until they do,
    // keep the loading row instead of a settled empty/"no suggestions" state.
    // A closed-enum hit is already the answer, so it does not wait.
    const awaitingObservedValues =
      run !== null &&
      ctx.observed === undefined &&
      !valueMatches.matchedClosedEnum &&
      run.text.length >= MIN_VALUE_MATCH_LENGTH &&
      registry.fields.some(
        (field) =>
          isValueMatchField(field) && (field.knownValues?.length ?? 0) === 0,
      );
    if (
      fields.length +
        operators.length +
        patterns.length +
        matchingFilters.length +
        searchScopes.length +
        presence.length ===
      0
    ) {
      if (!awaitingObservedValues) return null;
      return {
        stage: "field",
        from: bodyStart,
        to,
        loading: true,
        sections: [],
      };
    }
    return {
      stage: "field",
      from: bodyStart,
      to,
      loading: awaitingObservedValues,
      // Arm Enter on a field only when a bare word EXACTLY names a field
      // (id/alias) — `name` → `name:`. A mere prefix/substring match (`n`,
      // `ess`) must NOT hijack Enter: the user is likely typing a free-text
      // search (e.g. `ess` to find "messages"), so Enter commits the text. The
      // field still appears in the dropdown for arrow/click selection. Inside an
      // existing `key:` (caret before the colon) the prefix-complete behavior is
      // unchanged.
      autoHighlight:
        colon === -1
          ? registry.resolveField(keyPart) !== null
          : resolvedKey === null && fields.length > 0,
      sections: [
        // Fields stay first: options[0] must remain the field so the
        // exact-alias autoHighlight (Enter → `level:`) keeps picking it.
        // Concrete facet matches beat the generic operator/pattern syntax help
        // and the full-text fallback.
        ...section(SECTION_FIELDS, fields),
        ...section(SECTION_MATCHING_FILTERS, matchingFilters),
        ...section(SECTION_PRESENCE, presence),
        ...section(SECTION_OPERATORS, operators),
        ...section(SECTION_PATTERNS, patterns),
        ...section(SECTION_SEARCH_IN, searchScopes),
      ],
    };
  }

  // Value stage: complete the comma segment under the caret.
  const keyRaw = tokenBody.slice(0, colon);
  const ref = registry.resolveField(keyRaw);
  if (ref === null) return null;

  const valuePart = tokenBody.slice(colon + 1);
  const relValuePos = relPos - colon - 1;
  const valueStart = bodyStart + colon + 1;
  const grouped = groupedValueSegment(valuePart, relValuePos, valueStart);
  const segments = grouped === null ? splitOutsideQuotes(valuePart, ",") : [];
  const seg =
    grouped === null
      ? (segments.find(
          (s) =>
            relValuePos >= s.offset && relValuePos <= s.offset + s.text.length,
        ) ?? segments[segments.length - 1]!)
      : null;
  const segFromBase = grouped?.from ?? valueStart + seg!.offset;
  const activeValueText = grouped?.typed ?? seg!.text;
  // Comparison/exact operator prefixes belong to the op, not the typed value,
  // and put the value into free-form entry (valueStageSections bails on them).
  // This set MUST mirror langQ's OPERATOR_PREFIXES (>= <= > < =) — nothing more.
  // After the glob migration `~`/`^`/`$` are LITERAL value chars (not ops) and
  // `*` is a positional glob ANCHOR: treating any of them as a prefix wrongly
  // suppressed the popover for the canonical `name:*chat*` contains form. The
  // glob is instead unwrapped to its bare core below so the value stage stays
  // live and offers re-scope / re-form suggestions.
  const valuePrefix =
    grouped === null
      ? (activeValueText.match(/^(>=|<=|>|<|=)/)?.[0] ?? "")
      : "";
  const glob =
    grouped === null && valuePrefix === "" ? parseGlob(activeValueText) : null;
  const segFrom = segFromBase + valuePrefix.length;
  const segTo = grouped?.to ?? segFromBase + seg!.text.length;
  // Drop quotes so the typed text matches observed values (both the grouped
  // and non-grouped value segments go through the same helper). For a glob
  // value the typed text is the bare core inside the `*`s.
  const typedSegment =
    glob !== null ? glob.core : activeValueText.slice(valuePrefix.length);
  const typedRaw = stripValueQuotes(typedSegment);
  // An empty OR whitespace-only value is "no value typed yet": normalize it to
  // "" so the value stage stays a plain, unarmed list — no active value, no
  // autoHighlight, no match-op refinements. Without this, a lone space typed
  // between empty quotes (`traceName:" "`) ranked every observed value that
  // CONTAINS a space and armed the first for Enter, committing an unwanted
  // value (LFE-10501 BUG B). A value with real content plus surrounding spaces
  // (`"foo "`) still counts as typed.
  const typed = typedRaw.trim().length === 0 ? "" : typedRaw;
  const groupedPlanAttrs =
    grouped === null ? {} : { keepOpenOnPick: !grouped.completeGroup };

  const staged = valueStageSections({
    grouped: grouped !== null,
    ref,
    typed,
    quoted: grouped?.quoted ?? typedSegment.startsWith('"'),
    valuePrefix,
    observed: ctx.observed,
    erroredColumns: ctx.erroredColumns,
    tokenSpan: { from: start, to: term?.to ?? caret },
    negated,
    registry,
  });
  if (staged === null) return null;
  if (staged.loading) {
    return {
      stage: "value",
      from: segFrom,
      to: segTo,
      loading: true,
      sections: staged.sections,
      ...(staged.requestColumns
        ? { requestColumns: staged.requestColumns }
        : {}),
      ...groupedPlanAttrs,
    };
  }
  const flatValues = staged.sections
    .flatMap((s) => s.options)
    .filter((o) => o.kind === "value");
  return {
    stage: "value",
    from: segFrom,
    to: segTo,
    loading: false,
    // Exact suggestions still need completion to insert the exact-match operator.
    // Otherwise a complete value leaves Enter to commit the typed query.
    autoHighlight:
      typed.length > 0 &&
      flatValues.length > 0 &&
      ((ref.type === "field" && ref.field.exactSuggestions === true) ||
        !flatValues.some((o) => o.kind === "value" && o.value === typed)),
    sections: staged.sections,
    ...groupedPlanAttrs,
  };
}

/**
 * Apply a picked completion option to the draft — the pure text/caret half of
 * the composer's `pickOption` (the composer keeps the DOM/selection side
 * effects and whole-query `recent`/`preset` replacements, which is why those
 * are excluded here). Returns the rewritten draft, the caret offset to place inside
 * it, and whether the popover should stay open.
 *
 * The classification is the crux: an option that INVITES MORE INPUT leaves the
 * caret where it lands — a `field:` key awaiting a value, a `metadata.` prefix,
 * an open `tags:(` group, and a comparison/logical OPERATOR awaiting its value.
 * An option that COMPLETES a filter at the END of the draft appends a trailing
 * space and drops the caret AFTER it (outside the finished pill), reopening
 * field suggestions for the next filter.
 */
export function applyPick(
  option: Exclude<CompletionOption, { kind: "recent" | "preset" }>,
  current: string,
  plan: CompletionPlan,
): { next: string; caret: number; keepOpen: boolean } {
  let insert: string;
  let keepOpen: boolean;
  let replaceFrom = plan.from;
  let replaceTo = plan.to;
  if (option.kind === "field") {
    // Replacing the key of an existing filter: the span ends AT the colon, so
    // the insert must not bring its own.
    const colonFollows = current.slice(plan.to).startsWith(":");
    insert = option.fieldId.endsWith(".")
      ? option.fieldId
      : colonFollows
        ? option.fieldId
        : `${option.fieldId}:`;
    keepOpen = true;
  } else if (option.kind === "value") {
    insert = option.insert ?? serializeValue(option.value);
    keepOpen = plan.keepOpenOnPick ?? false;
  } else {
    insert = option.insert;
    // A scope rewrite carries its own span (the whole coalesced free-text run),
    // so it replaces that, not just the token under the caret.
    if (option.kind === "pattern" && option.replaceSpan) {
      replaceFrom = option.replaceSpan.from;
      replaceTo = option.replaceSpan.to;
    }
    // A trailing `:`, ` `, or `(` drops the caret into an interactive context
    // (value stage, next field, or an open `tags:(` group) — keep the popover
    // open so the next pick is immediate.
    keepOpen =
      (option.kind === "pattern" && option.requiresInput === true) ||
      option.insert.endsWith(":") ||
      option.insert.endsWith(" ") ||
      option.insert.endsWith("(");
  }

  const grouped = plan.keepOpenOnPick ?? false;
  const invitesMoreInput =
    option.kind === "field" || // a `field:` key always needs a value next
    // A comparison (`>`, `>=`, …) or logical (AND/NOT) OPERATOR awaits its
    // value next, so keep the caret in the block instead of appending a space
    // and jumping outside it. Without this, a `latency:` → `>` pick landed
    // `latency:> ` with the caret after the space, so the number typed OUTSIDE
    // the filter (LFE-10501 BUG A). AND/NOT already carry a trailing space, so
    // this only changes the value-stage comparison operators.
    option.kind === "operator" ||
    (option.kind === "pattern" && option.requiresInput === true) ||
    insert.endsWith(":") ||
    insert.endsWith(" ") ||
    insert.endsWith("(");
  const completesFilterAtEnd =
    !grouped &&
    !invitesMoreInput &&
    current.slice(replaceTo).trim().length === 0;
  if (completesFilterAtEnd) {
    insert += " ";
    // Consume any existing trailing whitespace so the space never doubles.
    replaceTo = current.length;
    keepOpen = true;
  }

  const next =
    current.slice(0, replaceFrom) + insert + current.slice(replaceTo);
  return { next, caret: replaceFrom + insert.length, keepOpen };
}

/** Flat option list in render order (keyboard navigation walks this). */
/** @internal */
export function flattenOptions(
  plan: CompletionPlan | null,
): CompletionOption[] {
  if (plan === null) return [];
  return plan.sections.flatMap((s) => s.options);
}
