// @vitest-environment node

import { describe, expect, it } from "vitest";

import {
  createFieldRegistry,
  EVENTS_FIELD_REGISTRY,
  withKeyedFieldOptions,
} from "./fields";
import { parse, serialize } from "./langQ";
import {
  MAX_QUERY_DIAGNOSTICS,
  semanticDiagnostics,
  validateQuery,
} from "./validate";

describe("validateQuery — large value groups", () => {
  it("accepts a thousand IDs in one value group", () => {
    const values = Array.from(
      { length: 1000 },
      (_, index) =>
        `${index.toString(16).padStart(8, "0")}-aaaa-4bbb-8ccc-dddddddddddd`,
    );
    expect(validateQuery(`id:(${values.join(" OR ")})`).valid).toBe(true);
  });

  it("bounds malformed-group diagnostics without truncating source or hiding errors after warnings", () => {
    const query = `name:(${"a ".repeat(20000)})`;
    const result = validateQuery(query);
    expect(result.valid).toBe(false);
    expect(result.diagnostics).toHaveLength(MAX_QUERY_DIAGNOSTICS + 1);
    expect(result.diagnostics.at(-1)).toMatchObject({
      severity: "error",
      message: `Only the first ${MAX_QUERY_DIAGNOSTICS} query diagnostics are shown.`,
    });
    expect(result.ast).toMatchObject({
      kind: "filter",
      key: "name",
      span: { from: 0, to: query.length },
    });
    if (result.ast?.kind !== "filter") throw new Error("Expected filter AST");
    expect(result.ast.values).toHaveLength(20000);
    expect(query.slice(result.ast.span!.from, result.ast.span!.to)).toBe(query);

    const warningQuery = "has:level ".repeat(MAX_QUERY_DIAGNOSTICS + 10);
    const warningOnly = validateQuery(warningQuery);
    expect(warningOnly.valid).toBe(true);
    expect(warningOnly.diagnostics).toHaveLength(MAX_QUERY_DIAGNOSTICS + 1);
    expect(warningOnly.diagnostics.at(-1)?.severity).toBe("warning");
    const laterError = validateQuery(`${warningQuery}metadata.region:(a OR b)`);
    expect(laterError.valid).toBe(false);
    expect(laterError.diagnostics).toHaveLength(MAX_QUERY_DIAGNOSTICS + 1);
    expect(laterError.diagnostics.at(-1)?.severity).toBe("error");
  });

  it("keeps URL-backed search text bounded across search scopes", () => {
    const phrase = "x".repeat(2048);
    for (const prefix of ["", "content:", "all:", "in:id "]) {
      expect(validateQuery(`${prefix}${phrase}`).valid).toBe(true);
      const result = validateQuery(`${prefix}${phrase}x`);
      expect(result.valid).toBe(false);
      expect(result.diagnostics).toContainEqual({
        from: 0,
        to: prefix.length + phrase.length + 1,
        severity: "error",
        message: "Search text is too long (2049 chars, max 2048)",
      });
    }
  });
});

function warnings(query: string): string[] {
  const { ast } = parse(query);
  return semanticDiagnostics(ast, query.length)
    .filter((d) => d.severity === "warning")
    .map((d) => d.message);
}

describe("semanticDiagnostics — has: polarity", () => {
  it("positive has: on a non-nullable field matches everything", () => {
    expect(warnings("has:level")).toContain(
      '"level" always has a value — this filter matches everything',
    );
  });

  // `-has:level` lowers to `level IS NULL`, which is vacuously false on a
  // non-nullable column — it matches NOTHING, the opposite of the positive
  // form. The warning must flip with polarity.
  it("negated has: on a non-nullable field matches nothing (dash form)", () => {
    expect(warnings("-has:level")).toContain(
      '"level" always has a value — this filter matches nothing',
    );
  });

  it("negated has: on a non-nullable field matches nothing (NOT keyword)", () => {
    expect(warnings("NOT has:level")).toContain(
      '"level" always has a value — this filter matches nothing',
    );
  });

  it("double negation matches everything again", () => {
    expect(warnings("NOT NOT has:level")).toContain(
      '"level" always has a value — this filter matches everything',
    );
  });
});

describe("validateQuery — merged-diagnostic dedup", () => {
  // The parser (pushOpIssue) and the adapter (operatorIssue in lowerFilter)
  // both flag the same operator/field mismatch at the same span. validateQuery
  // merges the two lists, so it must dedupe — otherwise the global tooltip and
  // aria-live region announce the same message twice for a single typo.
  function errorMessages(query: string): string[] {
    return validateQuery(query)
      .diagnostics.filter((d) => d.severity === "error")
      .map((d) => d.message);
  }

  it.each(["-metadata.region:>5", "level:>5", "traceTags:*tag*", "xyz:1"])(
    "emits each error message once for %s",
    (query) => {
      const messages = errorMessages(query);
      expect(messages.length).toBeGreaterThan(0);
      expect(new Set(messages).size).toBe(messages.length);
    },
  );

  // A `key:` typo (no value) is flagged by BOTH the parser and the adapter; the
  // two messages must be identical so dedup collapses them to ONE (two
  // different strings would both survive — the prior bug).
  it.each([
    ["level:", 'Missing value after "level:"'],
    ["tags:", 'Missing value after "tags:"'],
    ["metadata.region:", 'Missing value after "metadata.region:"'],
    ["has:", 'Missing value after "has:"'],
    // textSearch column with no value; operator-prefix forms carry the prefix
    // in the parser's wording — both previously doubled.
    ["input:", 'Missing value after "input:"'],
    ["level:=", 'Missing value after "level:="'],
    ["latency:>", 'Missing value after "latency:>"'],
  ])(
    "surfaces exactly one empty-value diagnostic for %s",
    (query, expected) => {
      expect(errorMessages(query)).toEqual([expected]);
    },
  );
});

describe("validateQuery — compatibility scope diagnostics", () => {
  it("anchors an unsupported scope to its token beside other query terms", () => {
    const query = "env:prod in:unknown refund";
    const result = validateQuery(query);

    expect(result.valid).toBe(false);
    expect(result.diagnostics).toEqual([
      {
        from: query.indexOf("in:unknown"),
        to: query.indexOf("in:unknown") + "in:unknown".length,
        severity: "error",
        message: expect.stringContaining("Unsupported search scope"),
      },
    ]);
  });

  it("anchors a missing phrase to the scope that requires it", () => {
    const query = "env:prod in:id";

    expect(validateQuery(query).diagnostics).toEqual([
      {
        from: query.indexOf("in:id"),
        to: query.length,
        severity: "error",
        message: "Add search text after in:",
      },
    ]);
  });

  it("validates a scope with its phrase elsewhere in the query", () => {
    expect(validateQuery("env:prod in:id refund")).toMatchObject({
      valid: true,
      diagnostics: [],
    });
  });

  it("anchors a duplicate scope to the second scope token", () => {
    const query = "assistant in:id in:content";

    expect(validateQuery(query).diagnostics).toEqual([
      {
        from: query.indexOf("in:content"),
        to: query.length,
        severity: "error",
        message: "Only one in: scope selection is supported",
      },
    ]);
  });

  it("does not add a missing-phrase error to competing scoped searches", () => {
    const query = "env:prod content:refund in:id";

    expect(validateQuery(query).diagnostics).toEqual([
      {
        from: 0,
        to: query.length,
        severity: "error",
        message:
          "Only one search phrase is supported — use either bare text or one scoped search",
      },
    ]);
  });
});

// LFE-11017: a partial filter token that isn't a complete expression must not
// silently apply to the query. A bare field word (`type`, no operator/value)
// used to parse as free text and lower to a full-text searchQuery, wiping the
// results with no signal — while `type:` already errored. It must now be
// treated as an incomplete filter (excluded from the query, rendered red),
// WITHOUT flagging deliberate multi-word free-text phrases.
describe("validateQuery — incomplete bare field token (LFE-11017)", () => {
  const errors = (query: string): string[] =>
    validateQuery(query)
      .diagnostics.filter((d) => d.severity === "error")
      .map((d) => d.message);
  const isValid = (query: string): boolean => validateQuery(query).valid;

  it.each(["type", "level", "env", "tags", "TYPE", "metadata.region"])(
    "flags a lone bare field word %s as an incomplete filter",
    (query) => {
      expect(isValid(query)).toBe(false);
      expect(errors(query).some((m) => m.startsWith("Incomplete filter"))).toBe(
        true,
      );
    },
  );

  it("flags a bare field word appended after an existing filter (the repro)", () => {
    expect(isValid("name:foo type")).toBe(false);
    expect(
      errors("name:foo type").some((m) => m.startsWith("Incomplete filter")),
    ).toBe(true);
  });

  it("does not flag a deliberate multi-word phrase containing a field word", () => {
    expect(isValid("type error")).toBe(true);
    expect(isValid("session timeout")).toBe(true);
    expect(isValid("name:foo type error")).toBe(true);
  });

  // Adjacency (nit 1): the guard is per free-text RUN, not "sole text node".
  it("flags a standalone field word isolated by a filter, even with other free text present", () => {
    // `type` stands alone (the filter separates it from the free text `error`),
    // so it is still an incomplete filter even though a second free-text token
    // exists elsewhere in the query — the old "exactly one text node" scoping
    // missed this.
    expect(isValid("type name:foo error")).toBe(false);
    expect(
      errors("type name:foo error").some((m) =>
        m.startsWith("Incomplete filter"),
      ),
    ).toBe(true);
  });

  it("leaves a field word glued to adjacent free text as a phrase (justified)", () => {
    // Adjacent free-text words are ONE contiguous-substring phrase; we cannot
    // tell `hello type` (phrase) from `hello` + an incomplete `type`, and
    // flagging a glued/trailing word would break real phrases like `error
    // type` / `content type`. So a word glued to other free text is never
    // flagged — only a word standing on its own is.
    expect(isValid("hello type")).toBe(true);
    expect(isValid("error type")).toBe(true);
    expect(isValid("content type")).toBe(true);
  });

  it("does not flag a quoted field word (explicit literal text search)", () => {
    expect(isValid('"type"')).toBe(true);
    expect(errors('"type"')).toEqual([]);
  });

  it("does not flag free text that is not a field name", () => {
    expect(isValid("hello")).toBe(true);
    expect(isValid("refund policy")).toBe(true);
  });

  it("still flags the colon-but-no-value form (unchanged existing error)", () => {
    // `type:` keeps its own "Missing value" error — NOT the incomplete-filter one.
    const msgs = errors("type:");
    expect(msgs).toContain('Missing value after "type:"');
    expect(msgs.some((m) => m.startsWith("Incomplete filter"))).toBe(false);
  });

  it("accepts a complete expression", () => {
    expect(isValid("type:chat")).toBe(true);
    expect(isValid("name:foo type:chat")).toBe(true);
  });

  it("round-trips a committed field-word free text as a quoted literal", () => {
    // The reverse of the guard: a legacy searchQuery=`type` must serialize as
    // `"type"` so it re-derives valid, not as a bare token that lands red.
    const text = serialize({ kind: "text", value: "type" });
    expect(text).toBe('"type"');
    expect(isValid(text)).toBe(true);
  });

  // Serializer adjacency (nit 2): the field-name force-quote must be per-run,
  // not per-word — a phrase word must NOT be quoted in isolation.
  it("does not corrupt a multi-word phrase when serializing (no per-word quoting)", () => {
    // Would have produced `"type" error` / `"session" timeout` before the fix.
    expect(serialize(parse("type error").ast)).toBe("type error");
    expect(serialize(parse("session timeout").ast)).toBe("session timeout");
    expect(serialize(parse("error type").ast)).toBe("error type");
    // …and each still re-parses valid (no red chip).
    expect(isValid("type error")).toBe(true);
    expect(isValid("session timeout")).toBe(true);
  });

  it("force-quotes a standalone field word beside a filter so the derive stays valid", () => {
    // A searchQuery of `type` alongside a filter derives to `name:foo "type"`,
    // not the red `name:foo type`. The word is standalone (a filter separates
    // it), so it IS quoted — the phrase carve-out above does not apply.
    const text = serialize({
      kind: "and",
      children: [
        { kind: "filter", key: "name", op: "=", values: ["foo"] },
        { kind: "text", value: "type" },
      ],
    });
    expect(text).toContain('"type"');
    expect(isValid(text)).toBe(true);
  });
});

describe("validateQuery — keyedOptions value diagnostics", () => {
  const baseTopicsRegistry = createFieldRegistry({
    ...EVENTS_FIELD_REGISTRY,
    keyedOptionNamespaces: { topics: "topics" },
  });
  const loadedTopicsRegistry = withKeyedFieldOptions(
    baseTopicsRegistry,
    "topics",
    {
      Issues: [
        { value: "topic-active-1", displayValue: "Login timeout" },
        { value: "topic-active-2", displayValue: "Billing error" },
      ],
      EmptyFacet: [],
    },
  );

  it("accepts valid display names and canonical IDs without diagnostics", () => {
    expect(
      validateQuery(
        'topics.Issues:"Login timeout"',
        undefined,
        loadedTopicsRegistry,
      ),
    ).toMatchObject({ valid: true, diagnostics: [] });

    expect(
      validateQuery(
        "topics.Issues:topic-active-1",
        undefined,
        loadedTopicsRegistry,
      ),
    ).toMatchObject({ valid: true, diagnostics: [] });
  });

  it("warns without blocking on retired or unknown keyedOptions values", () => {
    const staleId = "325c74a759b9302d5f2871c95040e983a1aecbe2a38cdd68";
    const single = validateQuery(
      `env:prod topics.Issues:${staleId}`,
      undefined,
      loadedTopicsRegistry,
    );
    expect(single.valid).toBe(true);
    expect(single.diagnostics).toEqual([
      {
        from: "env:prod ".length,
        to: `env:prod topics.Issues:${staleId}`.length,
        severity: "warning",
        code: "unknown-keyed-option",
        message: `"${staleId}" no longer exists in topics.Issues`,
      },
    ]);

    const negated = validateQuery(
      `-topics.Issues:${staleId}`,
      undefined,
      loadedTopicsRegistry,
    );
    expect(negated.valid).toBe(true);
    expect(negated.diagnostics).toEqual([
      expect.objectContaining({
        severity: "warning",
        code: "unknown-keyed-option",
      }),
    ]);

    const mixed = validateQuery(
      `topics.Issues:("Login timeout" OR ${staleId})`,
      undefined,
      loadedTopicsRegistry,
    );
    expect(mixed.valid).toBe(true);
    expect(mixed.diagnostics).toEqual([
      expect.objectContaining({
        severity: "warning",
        code: "unknown-keyed-option",
        message: `"${staleId}" no longer exists in topics.Issues`,
      }),
    ]);
  });

  it("does not emit false positives while options are loading or empty for a key", () => {
    // Options not yet loaded (no keyedOptionMaps)
    expect(
      validateQuery("topics.Issues:stale-id", undefined, baseTopicsRegistry),
    ).toMatchObject({ valid: true, diagnostics: [] });

    // Key absent from loaded keyedOptionMaps
    expect(
      validateQuery("topics.Intent:stale-id", undefined, loadedTopicsRegistry),
    ).toMatchObject({ valid: true, diagnostics: [] });

    // Key present with empty options list
    expect(
      validateQuery(
        "topics.EmptyFacet:stale-id",
        undefined,
        loadedTopicsRegistry,
      ),
    ).toMatchObject({ valid: true, diagnostics: [] });
  });

  it("accepts legacy bare topic names when display values are disambiguated", () => {
    const disambiguatedRegistry = withKeyedFieldOptions(
      baseTopicsRegistry,
      "topics",
      {
        Intent: [
          {
            value: "topic-a",
            displayValue: "Support (Rule A)",
            name: "Support",
          },
          {
            value: "topic-b",
            displayValue: "Support (Rule B)",
            name: "Support",
          },
        ],
      },
    );

    expect(
      validateQuery("topics.Intent:Support", undefined, disambiguatedRegistry),
    ).toMatchObject({ valid: true, diagnostics: [] });

    expect(
      validateQuery(
        'topics.Intent:"Support (Rule A)"',
        undefined,
        disambiguatedRegistry,
      ),
    ).toMatchObject({ valid: true, diagnostics: [] });
  });
});
