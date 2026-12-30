// @vitest-environment node

import {
  applyPick,
  flattenOptions,
  planInputCompletions,
  SECTION_COMPARE_OPS,
  SECTION_FIELDS,
  SECTION_MATCH_OPS,
  SECTION_MATCHING_FILTERS,
  SECTION_RECENT,
  SECTION_VALUES,
  type CompletionOption,
  type InputCompletionContext,
} from "@/src/features/search-bar/lib/completions";
import {
  toObservedOptions,
  type ObservedOptions,
} from "@/src/features/search-bar/lib/observed-options";
import {
  createFieldRegistry,
  EVENTS_FIELD_REGISTRY,
  fieldRegistryFromColumns,
} from "./fields";
import { planCommit } from "./commit";
import { validateQuery } from "./validate";

const OBSERVED: ObservedOptions = {
  level: [
    { value: "ERROR", count: 12 },
    { value: "WARNING", count: 3 },
  ],
  environment: [{ value: "production" }, { value: "dev" }],
  scores_avg: [{ value: "accuracy" }],
  score_categories: [{ value: "feedback" }],
  score_booleans: [{ value: "flag" }],
  "score_categories.feedback": [{ value: "positive" }, { value: "negative" }],
  "metadata.region": [{ value: "eu" }, { value: "us" }],
};

function plan(
  input: string,
  caret: number,
  overrides: Partial<InputCompletionContext> = {},
) {
  return planInputCompletions({
    input,
    caret,
    observed: OBSERVED,
    recents: [],
    currentQueryText: input,
    ...overrides,
  });
}

describe("experiment target completions", () => {
  const registry = createFieldRegistry({
    ...EVENTS_FIELD_REGISTRY,
    targeting: {
      defaultTarget: "all",
      supports: () => true,
      targets: [
        {
          id: "all",
          label: "All experiments",
          displayLabel: "All experiments",
          keyword: true,
        },
        {
          id: "baseline",
          label: "baseline",
          displayLabel: "Baseline",
          keyword: true,
        },
        { id: "run-a", label: "Run A" },
      ],
    },
  });
  const targetedPlan = (input: string, caret = input.length) =>
    planInputCompletions(
      {
        input,
        caret,
        observed: OBSERVED,
        recents: [],
        currentQueryText: input,
      },
      registry,
    );

  it("changes scope on one condition and preserves another condition", () => {
    const input = "baseline.level:ERROR scores.accuracy:>0.8";
    const p = targetedPlan(input, 18)!;
    const option = flattenOptions(p).find(
      (option) => option.id === "target:run-a",
    )!;
    if (option.kind !== "pattern")
      throw new Error("Expected experiment option");
    expect(applyPick(option, input, p).next).toBe(
      '"Run A".level:ERROR scores.accuracy:>0.8',
    );
    const all = flattenOptions(p).find((option) => option.id === "target:all")!;
    if (all.kind !== "pattern") throw new Error("Expected experiment option");
    expect(applyPick(all, input, p).next).toBe(
      '"All experiments".level:ERROR scores.accuracy:>0.8',
    );
  });
});

describe("planInputCompletions", () => {
  it("offers only declared scope rewrites and keeps compatibility in: out of suggestions", () => {
    const registry = createFieldRegistry({
      ...EVENTS_FIELD_REGISTRY,
      fields: [],
      defaultSearchType: ["id"],
      freeTextScopeLabel: "prompt names and tags",
      searchScopes: {
        content: {
          searchType: ["content"],
          label: "Content",
          description: "search prompt content",
        },
      },
    });
    const optionsFor = (input: string) =>
      flattenOptions(
        planInputCompletions(
          {
            input,
            caret: input.length,
            currentQueryText: input,
            observed: {},
            recents: [],
          },
          registry,
        ),
      );
    const fields = optionsFor("").filter((option) => option.kind === "field");
    expect(fields.some((option) => option.label === "content")).toBe(true);
    expect(fields.some((option) => option.label === "in")).toBe(false);
    const rewrites = optionsFor("refund policy").filter(
      (option) => option.kind === "pattern" && option.id.startsWith("scope:"),
    );
    expect(rewrites.map((option) => option.label)).toEqual([
      '"refund policy"',
      'content:"refund policy"',
    ]);
    for (const option of rewrites)
      expect(validateQuery(option.label, undefined, registry).valid).toBe(true);
    expect(
      optionsFor('content:"refund policy"').some(
        (option) => option.kind === "pattern" && option.id === "scope:default",
      ),
    ).toBe(true);
  });

  it("plans the empty stage with fields and recents", () => {
    const p = plan("", 0, { recents: ["level:ERROR"] });
    expect(p?.stage).toBe("empty");
    const titles = p?.sections.map((s) => s.title);
    expect(titles).toContain(SECTION_FIELDS);
    expect(titles).toContain(SECTION_RECENT);
  });

  it("always includes injected query presets at a blank top-level term", () => {
    const presetSections = [
      {
        title: "Reuse rule filters",
        options: [
          {
            id: "rule-filter:popular",
            label: "environment:production",
            detail: "Used by 8 evaluators",
            query: "environment:production",
          },
        ],
      },
    ];

    const empty = plan("", 0, { presetSections });
    const afterExistingFilters = plan("level:ERROR ", 12, {
      presetSections,
    });

    for (const result of [empty, afterExistingFilters]) {
      expect(result?.sections[0]).toMatchObject({
        title: "Reuse rule filters",
        options: [
          {
            kind: "preset",
            id: "rule-filter:popular",
            query: "environment:production",
          },
        ],
      });
      expect(result?.autoHighlight).not.toBe(true);
    }
  });

  it("caps all preset sections at ten and hides the current query", () => {
    const presetSections = [
      {
        title: "Primary presets",
        options: Array.from({ length: 6 }, (_, index) => ({
          id: `rule-filter:${index}`,
          label: `environment:env-${index}`,
          query: `environment:env-${index}`,
        })),
      },
      {
        title: "Secondary presets",
        options: Array.from({ length: 7 }, (_, index) => ({
          id: `rule-filter:${index + 6}`,
          label: `environment:env-${index + 6}`,
          query: `environment:env-${index + 6}`,
        })),
      },
    ];
    const currentQuery = "environment:env-2";
    const result = plan(`${currentQuery} `, currentQuery.length + 1, {
      presetSections,
    });
    const presets =
      result?.sections.filter((section) => section.title.endsWith("presets")) ??
      [];
    const presetIds = presets.flatMap((section) =>
      section.options.map((option) => option.id),
    );

    expect(presets.map((section) => section.options.length)).toEqual([5, 5]);
    expect(presetIds).not.toContain("rule-filter:2");
    expect(presetIds).toEqual([
      "rule-filter:0",
      "rule-filter:1",
      "rule-filter:3",
      "rule-filter:4",
      "rule-filter:5",
      "rule-filter:6",
      "rule-filter:7",
      "rule-filter:8",
      "rule-filter:9",
      "rule-filter:10",
    ]);
  });

  it("keeps only the first host preset when ids are duplicated", () => {
    const result = plan("", 0, {
      presetSections: [
        {
          title: "Reuse rule filters",
          options: [
            {
              id: "rule-filter:duplicate",
              label: "environment:first",
              query: "environment:first",
            },
            {
              id: "rule-filter:duplicate",
              label: "environment:second",
              query: "environment:second",
            },
            {
              id: "rule-filter:unique",
              label: "environment:third",
              query: "environment:third",
            },
          ],
        },
      ],
    });
    const presets = result?.sections.find(
      (section) => section.title === "Reuse rule filters",
    );

    expect(presets?.options).toMatchObject([
      {
        id: "rule-filter:duplicate",
        query: "environment:first",
      },
      {
        id: "rule-filter:unique",
        query: "environment:third",
      },
    ]);
  });

  it("ranks fields against the typed key prefix but does NOT arm Enter (free-text-first)", () => {
    // A bare prefix lists the field but must not hijack Enter — the user may be
    // typing a free-text search. Enter commits the text; the field is one
    // arrow-press away.
    const p = plan("lev", 3);
    expect(p?.stage).toBe("field");
    expect(p?.autoHighlight).toBe(false);
    const first = flattenOptions(p);
    expect(first[0]).toMatchObject({ kind: "field", fieldId: "level" });
  });

  it("always surfaces an exactly-named field first, even when ranking would drop it", () => {
    // `ttft` is an alias of timeToFirstToken but not a substring of it — label
    // ranking alone dropped the field entirely while the exact match armed
    // Enter, which then picked whatever happened to sit first instead of the
    // field the user named.
    const ttft = plan("ttft", 4);
    expect(ttft?.autoHighlight).toBe(true);
    expect(flattenOptions(ttft)[0]).toMatchObject({
      kind: "field",
      fieldId: "timeToFirstToken",
    });
    // `model` resolves to providedModelName; `modelId` merely ranks first by
    // label prefix — Enter must honor the alias, not the label ranking.
    const model = plan("model", 5);
    expect(model?.autoHighlight).toBe(true);
    expect(flattenOptions(model)[0]).toMatchObject({
      kind: "field",
      fieldId: "providedModelName",
    });
    // `has` (the pseudo-field) hoists its own entry above the hasInput/
    // hasParentObservation label matches.
    const has = plan("has", 3);
    expect(has?.autoHighlight).toBe(true);
    expect(flattenOptions(has)[0]).toMatchObject({
      kind: "field",
      fieldId: "has",
    });
  });

  it("arms Enter only when a bare word EXACTLY names a field", () => {
    // Exact field/alias name → arm Enter to start the filter (`level` → `level:`).
    expect(plan("level", 5)?.autoHighlight).toBe(true);
    expect(plan("env", 3)?.autoHighlight).toBe(true); // alias of environment
    // Prefix / substring matches must stay free-text-first (the reported bug:
    // `n` → name:, `ess` → sessionId:).
    expect(plan("n", 1)?.autoHighlight).toBe(false);
    expect(plan("ess", 3)?.autoHighlight).toBe(false); // substring of sessionId
    // No field match at all is already free-text-first.
    expect(plan("abc", 3)?.autoHighlight ?? false).toBe(false);
  });

  it("plans observed values in the value stage", () => {
    const p = plan("level:", 6);
    expect(p?.stage).toBe("value");
    const values = flattenOptions(p).filter((o) => o.kind === "value");
    expect(values.map((o) => o.kind === "value" && o.value)).toEqual([
      "ERROR",
      "WARNING",
    ]);
  });

  it("keeps the observed-value picker for name:/id: while searching as contains", () => {
    // name/id are textSearch (so `name:chat` is a substring search) but carry
    // suggestObservedValues, so the value stage still LISTS observed values and
    // — once a value is typed — offers the glob/exact refinements alongside.
    for (const column of ["name", "id"]) {
      const p = plan(`${column}:`, column.length + 1, {
        observed: { ...OBSERVED, [column]: [{ value: "checkout" }] },
      });
      expect(p?.stage, column).toBe("value");
      const values = flattenOptions(p).filter((o) => o.kind === "value");
      expect(
        values.map((o) => o.kind === "value" && o.value),
        column,
      ).toEqual(["checkout"]);
    }
    const labels = flattenOptions(
      plan("name:chat", 9, {
        observed: { ...OBSERVED, name: [{ value: "chat" }] },
      }),
    ).map((o) => o.label);
    expect(labels).toContain("*chat*"); // contains (the bare-value default)
    expect(labels).toContain("=chat"); // exact
  });

  it("rewrites a nullable field's null or empty value to -has: when that completion is picked", () => {
    const observed = { ...OBSERVED, traceName: [{ value: "checkout" }] };
    const emptyLabel = "is empty (-has:traceName)";
    for (const typed of ["null", "empty", "NULL"]) {
      const input = `traceName:${typed}`;
      const planned = plan(input, input.length, { observed });
      const option = flattenOptions(planned).find(
        (item) => item.kind === "pattern" && item.label === emptyLabel,
      );
      expect(option, typed).toMatchObject({
        kind: "pattern",
        insert: "-has:traceName",
      });
      if (!option || option.kind !== "pattern" || planned === null) continue;
      expect(applyPick(option, input, planned).next, typed).toBe(
        "-has:traceName ",
      );
    }

    const opened = plan("traceName:", "traceName:".length, { observed });
    expect(
      flattenOptions(opened).some(
        (item) => item.kind === "pattern" && item.label === emptyLabel,
      ),
    ).toBe(true);

    const prefix = plan("traceName:emp", "traceName:emp".length, {
      observed: { ...observed, traceName: [{ value: "employee-signup" }] },
    });
    const prefixLabels = flattenOptions(prefix).map((item) => item.label);
    expect(prefixLabels[0]).toBe("employee-signup");
    expect(prefixLabels.indexOf(emptyLabel)).toBeGreaterThan(0);

    const negated = plan("-traceName:null", "-traceName:null".length, {
      observed,
    });
    const present = flattenOptions(negated).find(
      (item) => item.kind === "pattern" && item.label.startsWith("is set"),
    );
    expect(present).toMatchObject({ kind: "pattern", insert: "has:traceName" });
    if (present && present.kind === "pattern" && negated) {
      expect(applyPick(present, "-traceName:null", negated).next).toBe(
        "has:traceName ",
      );
    }

    const pending = plan("userId:nul", "userId:nul".length, {
      observed: OBSERVED,
    });
    expect(pending?.loading).toBe(true);
    expect(pending?.requestColumns).toEqual(["userId"]);
    expect(
      flattenOptions(pending).some(
        (item) =>
          item.kind === "pattern" && item.label === "is empty (-has:userId)",
      ),
    ).toBe(true);

    const level = plan("level:null", "level:null".length);
    expect(
      flattenOptions(level).some(
        (item) => item.kind === "pattern" && item.label.startsWith("is empty"),
      ),
    ).toBe(false);

    // Picking the completion rewrites the token. Leaving it and committing
    // keeps the literal string "null".
    const committed = planCommit("traceName:null");
    expect(committed.status).toBe("committed");
    if (committed.status !== "committed") return;
    expect(committed.filters).toEqual([
      expect.objectContaining({
        column: "traceName",
        type: "stringOptions",
        operator: "any of",
        value: ["null"],
      }),
    ]);
  });

  it("keeps a whitespace-only value an unarmed plain list (space inside empty quotes)", () => {
    // LFE-10501 BUG B. `-traceName:""` with the caret between the quotes lists
    // observed values as a PLAIN, unarmed list — Enter commits the query, not a
    // value. Typing a space between the quotes (`-traceName:" "`) must NOT flip
    // that into an armed, committable value: a lone space matched every value
    // that CONTAINS a space and auto-highlighted the first, so Enter yielded an
    // unwanted `-traceName:"Codex Turn"`.
    const observed = {
      ...OBSERVED,
      traceName: [{ value: "Codex Turn" }, { value: "Other Trace" }],
    };
    // Empty quotes, caret between them — the baseline "just a list" state.
    const empty = plan('-traceName:""', 12, { observed });
    expect(empty?.stage).toBe("value");
    expect(empty?.autoHighlight ?? false).toBe(false);
    expect(
      flattenOptions(empty).some((o) => o.kind === "value" && o.active),
    ).toBe(false);

    // A space between the quotes, caret after it — must stay the same plain list.
    const spaced = plan('-traceName:" "', 13, { observed });
    expect(spaced?.stage).toBe("value");
    expect(spaced?.autoHighlight ?? false).toBe(false);
    const values = flattenOptions(spaced).filter((o) => o.kind === "value");
    // Full observed list still offered for browsing, but nothing armed/active.
    expect(values.map((o) => o.kind === "value" && o.value)).toEqual([
      "Codex Turn",
      "Other Trace",
    ]);
    expect(values.some((o) => o.kind === "value" && o.active)).toBe(false);
    // A lone space must not wrap into match-op refinements (`*" "*`) either.
    expect(spaced?.sections.map((s) => s.title) ?? []).not.toContain(
      SECTION_MATCH_OPS,
    );
  });

  it("still arms Enter for a real typed value prefix (space fix keeps normal typing)", () => {
    // Guard on the BUG B fix: only empty/whitespace-only values go unarmed. A
    // real prefix (`ER`) still ranks + arms Enter-to-complete.
    const p = plan("level:ER", 8);
    expect(p?.autoHighlight).toBe(true);
    const first = flattenOptions(p).find((o) => o.kind === "value");
    expect(first).toMatchObject({ kind: "value", value: "ERROR" });
  });

  it("marks a complete typed value active without arming Enter", () => {
    const p = plan("level:ERROR", 11);
    expect(p?.autoHighlight).toBe(false);
    const first = flattenOptions(p)[0];
    expect(first).toMatchObject({
      kind: "value",
      value: "ERROR",
      active: true,
    });
  });

  it("plans the value stage when switching a quoted value (strips both quotes)", () => {
    // A picked value with a space serializes to `traceName:"My Test Trace"`.
    // Clicking back into it to switch must still match the observed value —
    // the typed text has to drop BOTH quotes, not just the leading one.
    const p = plan('traceName:"My Test Trace"', 25, {
      observed: { ...OBSERVED, traceName: [{ value: "My Test Trace" }] },
    });
    expect(p?.stage).toBe("value");
    const first = flattenOptions(p)[0];
    expect(first).toMatchObject({
      kind: "value",
      value: "My Test Trace",
      active: true,
    });
  });

  it("plans the value stage when switching a grouped quoted value", () => {
    // Same as the non-grouped case but inside `(... OR ...)`: clicking into
    // `"My Tag"` must match the observed tag, so both quotes have to drop.
    const p = plan('traceTags:("My Tag" OR "Other")', 14, {
      observed: {
        ...OBSERVED,
        traceTags: [{ value: "My Tag" }, { value: "Other" }],
      },
    });
    expect(p?.stage).toBe("value");
    const values = flattenOptions(p)
      .filter((o) => o.kind === "value")
      .map((o) => (o.kind === "value" ? o.value : null));
    expect(values).toContain("My Tag");
  });

  it("omits the negation pattern when the term already starts with '-'", () => {
    // The user has committed to negation by typing `-`; suggesting the
    // negation pattern (which inserts its own `-`) would double-dash to
    // `--environment:`.
    const ids = flattenOptions(plan("-", 1)).map((o) => o.id);
    expect(ids).not.toContain("pat:negation");
  });

  it("offers comparisons for numeric fields", () => {
    const p = plan("latency:", 8);
    expect(p?.sections.map((s) => s.title)).toContain(SECTION_COMPARE_OPS);
    // No dead-end option: every comparison pick must insert a symbol. The old
    // `=` entry inserted "" — picking it left the draft unchanged (silent).
    const opts = flattenOptions(p);
    expect(opts.length).toBeGreaterThan(0);
    for (const o of opts) {
      expect("insert" in o && o.insert, JSON.stringify(o)).toBeTruthy();
    }
  });

  it("does not offer match operators for array fields (operatorIssue rejects them)", () => {
    const p = plan("traceTags:", 10, {
      observed: { ...OBSERVED, traceTags: [{ value: "a" }, { value: "b" }] },
    });
    expect(p?.stage).toBe("value");
    expect(p?.sections.map((s) => s.title)).not.toContain(SECTION_MATCH_OPS);
  });

  it("offers glob match refinements once a text value is typed", () => {
    // Empty value → nothing to wrap, no match-op section.
    const empty = plan("statusMessage:", 14);
    expect(empty?.sections.map((s) => s.title) ?? []).not.toContain(
      SECTION_MATCH_OPS,
    );
    // Typed value → wrap it in positional `*` globs (+ exact).
    const p = plan("statusMessage:rate", 18);
    expect(p?.sections.map((s) => s.title)).toContain(SECTION_MATCH_OPS);
    const labels = flattenOptions(p).map((o) => o.label);
    expect(labels).toContain("*rate*"); // contains
    expect(labels).toContain("rate*"); // starts with
    expect(labels).toContain("*rate"); // ends with
    expect(labels).toContain("=rate"); // exact
  });

  it("quotes glob refinements for values with whitespace", () => {
    // `My Test` must serialize to `*"My Test"*`, not the raw `*My Test*` the
    // lexer would split in half.
    const p = plan('statusMessage:"My Test"', 23);
    const inserts = flattenOptions(p).flatMap((o) =>
      "insert" in o ? [o.insert] : [],
    );
    expect(inserts).toContain('*"My Test"*'); // contains
    expect(inserts).toContain('"My Test"*'); // starts with
    expect(inserts).toContain('="My Test"'); // exact
  });

  it("suggests score names for score dot paths", () => {
    const p = plan("scores.", 7);
    const labels = flattenOptions(p).map((o) => o.label);
    expect(labels).toContain("scores.accuracy");
    expect(labels).toContain("scores.feedback");
    expect(labels).toContain("scores.flag");
  });

  it("shows overlapping boolean score names as boolean-only", () => {
    const observed = toObservedOptions(
      {
        scores_avg: [{ value: "flag" }],
        score_categories: [],
        score_booleans: [{ value: "flag" }],
      },
      false,
    );

    const option = flattenOptions(plan("scores.", 7, { observed })).find(
      (o) => o.label === "scores.flag",
    );

    expect(option).toMatchObject({
      label: "scores.flag",
      detail: "boolean score",
    });
  });

  it("suggests trace-score names for every accepted alias incl. singular tracescore.", () => {
    // The parser resolves tracescore./tracescores./trace_scores.; each must also
    // produce the score-name dropdown, or that spelling parses but suggests
    // nothing. (The singular form was previously missing from PATH_PREFIXES.)
    // All three trace score-name columns are requested + returned together, so
    // model the categorical/boolean ones as loaded-but-empty (lazy mode keys
    // loading on column presence, not value count).
    const observed = {
      ...OBSERVED,
      trace_scores_avg: [{ value: "nps" }],
      trace_score_categories: [],
      trace_score_booleans: [],
    };
    for (const prefix of ["tracescore.", "tracescores.", "trace_scores."]) {
      const p = plan(prefix, prefix.length, { observed });
      const labels = flattenOptions(p).map((o) => o.label);
      expect(labels, prefix).toContain("traceScores.nps");
    }
  });

  it("suggests categorical score values", () => {
    const p = plan("scores.feedback:", 16);
    expect(p?.sections.map((s) => s.title)).toContain(SECTION_VALUES);
    const values = flattenOptions(p).filter((o) => o.kind === "value");
    expect(values.map((o) => o.kind === "value" && o.value)).toEqual([
      "positive",
      "negative",
    ]);
  });

  it("suggests boolean score values", () => {
    const p = plan("scores.flag:", 12);
    const values = flattenOptions(p)
      .filter((o) => o.kind === "value")
      .map((o) => o.label);
    expect(values).toEqual(["true", "false"]);
  });

  it("suggests metadata values for known keys", () => {
    const p = plan("metadata.region:", 16);
    const values = flattenOptions(p).filter((o) => o.kind === "value");
    expect(values.map((o) => o.kind === "value" && o.value)).toEqual([
      "eu",
      "us",
    ]);
  });

  it("offers metadata match operators equality first", () => {
    const ops = plan("metadata.region:e", 17)?.sections.find(
      (s) => s.title === SECTION_MATCH_OPS,
    );
    expect(
      ops?.options.map((o) => [o.label, "detail" in o ? o.detail : undefined]),
    ).toEqual([
      ["=e", "equals"],
      ["e*", "starts with"],
      ["*e*", "contains"],
      ["*e", "ends with"],
    ]);
  });

  it("keeps a picked negative metadata number numeric, as typed", () => {
    const observed = { ...OBSERVED, "metadata.attempt": [{ value: "-1" }] };
    const p = plan("metadata.attempt:", 17, { observed });
    const value = flattenOptions(p).find((o) => o.kind === "value");
    const exact = plan("metadata.attempt:-1", 19, { observed })
      ?.sections.find((s) => s.title === SECTION_MATCH_OPS)
      ?.options.find((o) => o.id === "vop:exact");
    const picked = applyPick(
      value as Exclude<CompletionOption, { kind: "recent" | "preset" }>,
      "metadata.attempt:",
      p!,
    );
    expect(picked.next).toBe("metadata.attempt:-1 ");
    expect(exact && "insert" in exact && exact.insert).toBe("=-1");
  });

  it("keeps a quoted metadata number quoted when a suggestion is picked", () => {
    const observed = { ...OBSERVED, "metadata.attempt": [{ value: "12" }] };
    const text = 'metadata.attempt:"1';
    const p = plan(text, text.length, { observed });
    const value = flattenOptions(p).find((o) => o.kind === "value");
    const picked = applyPick(
      value as Exclude<CompletionOption, { kind: "recent" | "preset" }>,
      text,
      p!,
    );
    const exact = plan('metadata.attempt:"2"', 20, { observed })
      ?.sections.find((s) => s.title === SECTION_MATCH_OPS)
      ?.options.find((o) => o.id === "vop:exact");
    expect(picked.next).toBe('metadata.attempt:"12" ');
    expect(exact && "insert" in exact && exact.insert).toBe('="2"');
  });

  it("keeps a quoted metadata number quoted when picked inside a group", () => {
    const observed = { ...OBSERVED, "metadata.attempt": [{ value: "12" }] };
    const text = 'metadata.attempt:("1';
    const p = plan(text, text.length, { observed });
    const value = flattenOptions(p).find((o) => o.kind === "value");
    const picked = applyPick(
      value as Exclude<CompletionOption, { kind: "recent" | "preset" }>,
      text,
      p!,
    );
    expect(picked.next).toBe('metadata.attempt:("12"');
  });

  it("replaces only the value after a lowercase separator inside a group", () => {
    const observed = {
      ...OBSERVED,
      traceTags: [{ value: "bar" }, { value: "baz" }],
    };
    for (const separator of ["or", "And"]) {
      const text = `tags:(foo ${separator} ba`;
      const p = plan(text, text.length, { observed });
      expect(p?.stage, separator).toBe("value");
      expect(text.slice(p!.from, p!.to), separator).toBe("ba");
      const value = flattenOptions(p).find(
        (option) => option.kind === "value" && option.value === "bar",
      );
      if (!value || value.kind !== "value") {
        throw new Error(`Expected bar for ${separator}`);
      }
      expect(applyPick(value, text, p!).next, separator).toBe(
        `tags:(foo ${separator} bar`,
      );
    }
  });

  it("offers scoped full-text rewrites for free text, default scope first", () => {
    const p = plan("refund", 6);
    const opts = flattenOptions(p);
    // The typed text itself (default scope = ids+names+input+output) is the
    // first option — the anchor — ahead of the input:/output: rewrites.
    expect(opts[0]).toMatchObject({ id: "scope:default", label: "refund" });
    const labels = opts.map((o) => o.label);
    expect(labels).toContain("input:refund");
    expect(labels).toContain("output:refund");
    // Explicit content excludes IDs/names; all preserves the complete scope.
    expect(labels).toContain("content:refund");
    expect(labels).not.toContain("all:refund");
    expect(
      flattenOptions(plan("", 0)).some(
        (option) => option.kind === "field" && option.fieldId === "all",
      ),
    ).toBe(false);
    expect(validateQuery("all:refund").valid).toBe(true);
  });

  it("does not swallow a lowercase operator into a scope rewrite", () => {
    const beside = plan("hello or world", 1);
    const besideInput = flattenOptions(beside).find(
      (option) => option.id === "scope:input",
    );
    expect(besideInput && "insert" in besideInput && besideInput.insert).toBe(
      "input:hello",
    );
    expect(
      besideInput && "replaceSpan" in besideInput && besideInput.replaceSpan,
    ).toEqual({ from: 0, to: 5 });

    const joined = "name:foo and hello";
    const joinedPlan = plan(joined, joined.length);
    const joinedInput = flattenOptions(joinedPlan).find(
      (option) => option.id === "scope:input",
    );
    expect(joinedInput && "insert" in joinedInput && joinedInput.insert).toBe(
      "input:hello",
    );
    expect(
      joinedInput && "replaceSpan" in joinedInput && joinedInput.replaceSpan,
    ).toEqual({ from: joined.indexOf("hello"), to: joined.length });

    for (const phrase of ["terms and conditions", "Terms And Conditions"]) {
      const phrasePlan = plan(phrase, 2);
      const phraseInput = flattenOptions(phrasePlan).find(
        (option) => option.id === "scope:input",
      );
      expect(
        phraseInput && "insert" in phraseInput && phraseInput.insert,
        phrase,
      ).toBe(`input:"${phrase}"`);
    }
  });

  it("scopes the WHOLE coalesced free-text run, not just the caret word", () => {
    // Caret inside the middle word of `abc abc abc` — the rewrite must wrap the
    // whole run as a quoted phrase and carry its span, so picking it doesn't
    // strand the other words as free text.
    const p = plan("abc abc abc", 5);
    const opts = flattenOptions(p);
    const input = opts.find((o) => o.id === "scope:input");
    expect(input?.label).toBe('input:"abc abc abc"');
    expect(input && "insert" in input && input.insert).toBe(
      'input:"abc abc abc"',
    );
    expect(input && "replaceSpan" in input && input.replaceSpan).toEqual({
      from: 0,
      to: 11,
    });
  });

  it("scopes the WHOLE run even when a bare word matches a field alias", () => {
    // `tags` is a registered alias (traceTags), but with no `:` it is free text
    // — the parser/composer treat it so, and the run must expand across it.
    // Otherwise the rewrite wraps only `hello` and picking it strands `tags`.
    const p = plan("tags hello", 8);
    const input = flattenOptions(p).find((o) => o.id === "scope:input");
    expect(input?.label).toBe('input:"tags hello"');
    expect(input && "replaceSpan" in input && input.replaceSpan).toEqual({
      from: 0,
      to: 10,
    });
  });

  it("does not double-quote an already-quoted free-text phrase on scope rewrite", () => {
    // `"hello world"` already carries quotes; the rewrite reconstructs the
    // logical phrase and re-serializes it once, so the insert is
    // `input:"hello world"` — not the broken doubly-quoted
    // `input:"\"hello world\""` that searches for literal quotes.
    const p = plan('"hello world"', 6);
    const input = flattenOptions(p).find((o) => o.id === "scope:input");
    expect(input && "insert" in input && input.insert).toBe(
      'input:"hello world"',
    );
  });

  it("coalesces a quoted phrase + bare words into ONE clean phrase (no escaped quotes)", () => {
    // The compounding bug: a run that mixes an already-quoted phrase with bare
    // words (`"abc abc" abc`) must reconstruct to the logical `abc abc abc` and
    // re-serialize as a single `"abc abc abc"` — never `"abc abc\" abc"`.
    const p = plan('"abc abc" abc', 11);
    const opts = flattenOptions(p);
    const def = opts.find((o) => o.id === "scope:default");
    const input = opts.find((o) => o.id === "scope:input");
    expect(def && "insert" in def && def.insert).toBe('"abc abc abc"');
    expect(input && "insert" in input && input.insert).toBe(
      'input:"abc abc abc"',
    );
    // The whole raw run (quotes and all) is the replace span.
    expect(def && "replaceSpan" in def && def.replaceSpan).toEqual({
      from: 0,
      to: 13,
    });
  });

  it("teaches the positional-glob contains form, not the retired ~value", () => {
    // pat:contains must advertise + insert the `*value*` glob the parser now
    // understands; the old `name:~chat` lowered to a literal any-of on `~chat`.
    const p = plan("field", 5);
    const pat = flattenOptions(p).find((o) => o.id === "pat:contains");
    expect(pat?.label).toBe("field:*value*");
    expect(pat && "insert" in pat && pat.insert).toBe("name:*chat*");
  });

  it("offers scope switches when the caret is in an input: value", () => {
    // input:/output: are full-text scopes too — clicking into input:abc must
    // offer output:/default (and the glob refinements), each rewriting the WHOLE
    // token, never a switch back to input:.
    const p = plan("input:abc", 9);
    const opts = flattenOptions(p);
    const ids = opts.map((o) => o.id);
    expect(ids).toEqual(
      expect.arrayContaining(["scope:output", "scope:default"]),
    );
    expect(ids).not.toContain("scope:input");
    // content: was removed — never offered as a switch target.
    expect(ids).toContain("scope:content");
    const toOutput = opts.find((o) => o.id === "scope:output");
    expect(toOutput && "insert" in toOutput && toOutput.insert).toBe(
      "output:abc",
    );
    expect(
      toOutput && "replaceSpan" in toOutput && toOutput.replaceSpan,
    ).toEqual({ from: 0, to: 9 });
    // Glob refinements still ride alongside the scope switches.
    const labels = opts.map((o) => o.label);
    expect(labels).toContain("*abc*");
  });

  it("offers contains + exact for a negated input/output value, but no scope switches", () => {
    // tokenSpan covers the leading `-`, so a scope rewrite would splice it away
    // and flip `does not contain` → `contains` (the complement). The value
    // stage must suppress the switches when negated (match-op refinements stay).
    for (const q of ["-input:refund", "-output:refund"]) {
      const opts = flattenOptions(plan(q, q.length));
      const ids = opts.map((o) => o.id);
      expect(ids, q).not.toContain("scope:content");
      expect(ids, q).not.toContain("scope:output");
      expect(ids, q).not.toContain("scope:input");
      expect(ids, q).not.toContain("scope:default");
      // Starts/ends-with have no inverse operator, so they are gone. Contains
      // stays, and on a textSearch field exact stays too: `-input:=refund`
      // lowers to a `stringOptions none of` (exact inequality), distinct from
      // the substring `-input:refund` (does not contain).
      const labels = opts.map((o) => o.label);
      expect(labels, q).toContain("*refund*"); // contains (does not contain)
      expect(labels, q).toContain("=refund"); // exact (does not equal)
      expect(labels, q).not.toContain("refund*"); // starts with
      expect(labels, q).not.toContain("*refund"); // ends with
    }
  });

  it("offers exact on a negated id/name value (none-of), distinct from contains", () => {
    // id/name are textSearch fields with observed-value pickers. `-name:=foo`
    // is representable (-> stringOptions none of) and meaningfully different from
    // the substring `-name:foo` (does not contain), so the value stage offers it.
    const opts = flattenOptions(plan("-name:foo", "-name:foo".length));
    const labels = opts.map((o) => o.label);
    expect(labels).toContain("*foo*"); // contains (does not contain)
    expect(labels).toContain("=foo"); // exact (does not equal -> none of)
    expect(labels).not.toContain("foo*"); // starts with — no inverse op
    expect(labels).not.toContain("*foo"); // ends with — no inverse op
  });

  it("offers only contains on a negated exactOption value", () => {
    // Same parity as the textSearch case above, for exactOption text fields
    // (level/environment/name/…): starts-with (`^`) and ends-with (`$`) wrapped
    // in NOT are "not representable" (negationIssue), so picking them would land
    // a red invalid draft. The value stage must offer only the contains glob.
    const opts = flattenOptions(plan("-level:foo", "-level:foo".length));
    const labels = opts.map((o) => o.label);
    expect(labels).toContain("*foo*"); // contains (does not contain)
    expect(labels).not.toContain("foo*"); // starts with — no inverse op
    expect(labels).not.toContain("*foo"); // ends with — no inverse op
    expect(labels).not.toContain("=foo"); // exact — redundant w/ bare value
  });

  it("offers observed metadata/score names with grammar chars, quoted for insertion", () => {
    // An observed score named `foo:bar` (or a name with spaces) IS suggested:
    // the INSERTED text quotes the segment (`scores."foo:bar"`) so it re-lexes
    // as one token, while the LABEL stays the readable bare form (so it ranks
    // against the user's typed prefix).
    const observed = {
      ...OBSERVED,
      scores_avg: [{ value: "accuracy" }, { value: "foo:bar" }],
      metadata: [{ value: "region" }, { value: "a b" }],
    };
    const scoreOpts = flattenOptions(plan("scores.", 7, { observed }));
    expect(scoreOpts.map((o) => o.label)).toContain("scores.accuracy");
    const fooBar = scoreOpts.find((o) => o.label === "scores.foo:bar");
    expect(fooBar && "fieldId" in fooBar && fooBar.fieldId).toBe(
      'scores."foo:bar"',
    );
    const metaOpts = flattenOptions(plan("metadata.", 9, { observed }));
    expect(metaOpts.map((o) => o.label)).toContain("metadata.region");
    const spaced = metaOpts.find((o) => o.label === "metadata.a b");
    expect(spaced && "fieldId" in spaced && spaced.fieldId).toBe(
      'metadata."a b"',
    );
  });

  it("shows the observed type as the detail of a metadata key suggestion", () => {
    // Keys from the observed-metadata map carry a display-only type hint; a
    // key observed with multiple types (or only null) carries none. Dotted
    // keys (the OTel-attribute shape) are literal top-level keys.
    const observed = {
      ...OBSERVED,
      metadata: [
        { value: "hej", type: "number" },
        { value: "heyhey.abc", type: "string" },
        { value: "mixedKey" },
      ],
    };
    const opts = flattenOptions(plan("metadata.", 9, { observed }));
    const detailOf = (label: string) => {
      const o = opts.find((o) => o.label === label);
      return o && "detail" in o ? o.detail : undefined;
    };
    expect(detailOf("metadata.hej")).toBe("number");
    expect(detailOf("metadata.heyhey.abc")).toBe("string");
    expect(detailOf("metadata.mixedKey")).toBeUndefined();
    // Typing a key prefix ranks the matching key first and arms Enter.
    const prefixed = plan("metadata.heyhey", 15, { observed });
    expect(prefixed?.autoHighlight).toBe(true);
    expect(flattenOptions(prefixed)[0]?.label).toBe("metadata.heyhey.abc");
  });

  it("keeps the key-path popover open while typing the quote for a spaced name", () => {
    // The documented syntax is `scores."Rouge Score"`; typing the leading quote
    // must keep ranking the (bare-labelled) options instead of closing the
    // popover. Works the same for metadata.
    const observed = {
      ...OBSERVED,
      scores_avg: [{ value: "Rouge Score" }],
      metadata: [{ value: "my key" }],
    };
    for (const q of ['scores."', 'scores."Rou', 'scores."Rouge Score']) {
      const opts = flattenOptions(plan(q, q.length, { observed }));
      const hit = opts.find(
        (o) => "fieldId" in o && o.fieldId === 'scores."Rouge Score"',
      );
      expect(hit, q).toBeDefined();
    }
    const metaOpts = flattenOptions(plan('metadata."my', 12, { observed }));
    expect(
      metaOpts.find((o) => "fieldId" in o && o.fieldId === 'metadata."my key"'),
    ).toBeDefined();
  });

  it("promotes keyed option keys into top-level field completions when enabled", () => {
    const promotedRegistry = createFieldRegistry({
      ...EVENTS_FIELD_REGISTRY,
      keyedOptionNamespaces: { topics: "topics" },
      promoteKeyedOptionKeys: true,
    });
    const observed = {
      ...OBSERVED,
      topics: [
        { value: "Sentiment", type: "4 topics" },
        { value: "User Intent", type: "6 topics" },
      ],
    };
    const emptyOpts = flattenOptions(
      planInputCompletions(
        {
          input: "",
          caret: 0,
          observed,
          recents: [],
          currentQueryText: "",
        },
        promotedRegistry,
      ),
    );
    expect(emptyOpts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: "field",
          label: "topics.Sentiment",
          fieldId: "topics.Sentiment",
          detail: "4 topics",
        }),
        expect.objectContaining({
          kind: "field",
          label: "topics.User Intent",
          fieldId: 'topics."User Intent"',
          detail: "6 topics",
        }),
      ]),
    );
    const typedOpts = flattenOptions(
      planInputCompletions(
        {
          input: "sent",
          caret: 4,
          observed,
          recents: [],
          currentQueryText: "sent",
        },
        promotedRegistry,
      ),
    );
    expect(typedOpts[0]).toMatchObject({
      kind: "field",
      label: "topics.Sentiment",
      fieldId: "topics.Sentiment",
    });
  });

  it("quotes a spaced score name in the numeric compare-op example", () => {
    const observed = { ...OBSERVED, scores_avg: [{ value: "Rouge Score" }] };
    const q = 'scores."Rouge Score":';
    const details = flattenOptions(plan(q, q.length, { observed }))
      .map((o) => ("detail" in o ? o.detail : undefined))
      .filter(Boolean);
    expect(details.some((d) => d?.includes('scores."Rouge Score":'))).toBe(
      true,
    );
  });

  it("keeps the value stage live for a glob value (re-form + re-scope)", () => {
    // `output:*ole*` is a contains glob. Clicking into the value must still
    // plan the value stage: a leading `*` is a glob ANCHOR, not a value-
    // suppressing operator prefix. Regression for the popover going dead on
    // any glob-wrapped full-text value.
    const p = plan("output:*ole*", 9);
    expect(p?.stage).toBe("value");
    const opts = flattenOptions(p);
    const labels = opts.map((o) => o.label);
    // Match-op refinements operate on the BARE core (`ole`), not `*ole*`.
    expect(labels).toContain("*ole*"); // contains (current form)
    expect(labels).toContain("ole*"); // starts with
    expect(labels).toContain("=ole"); // exact
    const ids = opts.map((o) => o.id);
    expect(ids).toEqual(
      expect.arrayContaining(["scope:input", "scope:default"]),
    );
    expect(ids).not.toContain("scope:output");
    expect(ids).toContain("scope:content");
  });

  it("treats leading ~/^/$ as literal value chars, not suppressing prefixes", () => {
    // The value-prefix regex must mirror langQ's OPERATOR_PREFIXES (>= <= > < =)
    // and nothing more. After the glob migration `~`/`^`/`$` are literal chars,
    // so a value starting with one must still plan the value stage (wrapping the
    // literal), never bail to a blank popover.
    for (const value of ["~chat", "^chat", "$chat"]) {
      const p = plan(`statusMessage:${value}`, `statusMessage:${value}`.length);
      expect(p?.stage).toBe("value");
      // The match-op refinements wrap the WHOLE literal value (incl. the `~`).
      const labels = flattenOptions(p).map((o) => o.label);
      expect(labels).toContain(`*${value}*`);
    }
  });

  it("plans grouped value segments with keep-open for incomplete groups", () => {
    const p = plan("level:(ERROR OR ", 16);
    expect(p?.stage).toBe("value");
    expect(p?.keepOpenOnPick).toBe(true);
  });

  it("shows a loading row while observed values load", () => {
    const p = plan("level:", 6, { observed: undefined });
    expect(p?.loading).toBe(true);
  });

  describe("lazy filter-options (per-field on-demand loading)", () => {
    // observed is loaded for some columns but the typed field's column is absent
    // (not yet requested/streamed in). Distinct from observed === undefined.
    it("requests an option field's column and shows loading when its values are absent", () => {
      const p = plan("userId:", 7, { observed: OBSERVED });
      expect(p?.stage).toBe("value");
      expect(p?.loading).toBe(true);
      expect(p?.requestColumns).toEqual(["userId"]);
      expect(flattenOptions(p)).toHaveLength(0);
    });

    it("shows values (no loading, no request) once the column is present — even when empty", () => {
      const present = plan("userId:", 7, {
        observed: { ...OBSERVED, userId: [{ value: "u-1" }] },
      });
      expect(present?.loading).toBe(false);
      expect(present?.requestColumns).toBeUndefined();
      expect(flattenOptions(present).map((o) => o.label)).toContain("u-1");

      // Loaded-but-empty ([] present) is NOT loading. A nullable field still
      // offers the empty check in that list.
      const empty = plan("userId:", 7, {
        observed: { ...OBSERVED, userId: [] },
      });
      expect(empty?.loading).not.toBe(true);
      expect(empty?.requestColumns).toBeUndefined();
    });

    it("never lazy-loads a textSearch field with no server option list (id)", () => {
      // `id` is textSearch + suggestObservedValues but has no filter-options
      // column, so it must not show an endless loading row or request a column.
      const p = plan("id:abc", 6, { observed: OBSERVED });
      expect(p?.loading).toBe(false);
      expect(p?.requestColumns).toBeUndefined();
    });

    it("requests all score-name columns and shows loading on a score path", () => {
      const p = plan("scores.", 7, {
        observed: { level: [{ value: "ERROR" }] },
      });
      expect(p?.loading).toBe(true);
      expect(p?.requestColumns).toEqual([
        "scores_avg",
        "score_categories",
        "score_booleans",
      ]);
    });

    it("requests trace score-name columns while typing a trace score value", () => {
      const p = plan("traceScores.nps:", 16, {
        observed: { level: [{ value: "ERROR" }] },
      });
      expect(p?.loading).toBe(true);
      expect(p?.requestColumns).toEqual([
        "trace_scores_avg",
        "trace_score_categories",
        "trace_score_booleans",
      ]);
    });

    // A column whose fetch terminally errored settles to the empty state (no
    // loading row, no further request) — matching the sidebar — since there is no
    // auto-retry. Threaded per column via `erroredColumns`.
    it("settles an errored column to empty (no loading, no request)", () => {
      const field = plan("userId:", 7, {
        observed: OBSERVED,
        erroredColumns: new Set(["userId"]),
      });
      expect(field?.loading).not.toBe(true);
      expect(field?.requestColumns).toBeUndefined();

      const score = plan("scores.", 7, {
        observed: { level: [{ value: "ERROR" }] },
        erroredColumns: new Set([
          "scores_avg",
          "score_categories",
          "score_booleans",
        ]),
      });
      expect(score?.loading).not.toBe(true);
      expect(score?.requestColumns).toBeUndefined();
    });

    // One column's error must NOT block loading another (per-column, not global):
    // a userId timeout still lets sessionId load on demand.
    it("still loads a different column when an unrelated one errored", () => {
      const p = plan("sessionId:", 10, {
        observed: OBSERVED,
        erroredColumns: new Set(["userId"]),
      });
      expect(p?.loading).toBe(true);
      expect(p?.requestColumns).toEqual(["sessionId"]);
    });
  });

  it("never suggests the OR keyword between filters", () => {
    const p = plan("O", 1);
    const operators = flattenOptions(p).filter((o) => o.kind === "operator");
    expect(operators.map((o) => o.label)).not.toContain("OR");
  });

  describe("matching filters (contextual facet-value suggestions, LFE-10888)", () => {
    // Typing `mcp` must not ONLY offer full-text search: when a loaded facet
    // contains a matching value, the concrete `toolNames:mcp` filter is offered
    // alongside — drawn from LOADED columns only (never fanning out on-demand
    // option fetches).
    const observed: ObservedOptions = {
      ...OBSERVED,
      toolNames: [
        { value: "mcp", count: 42 },
        { value: "mcp-search", count: 7 },
      ],
      calledToolNames: [{ value: "web-mcp" }],
    };

    it("suggests column:value matches for a bare term, exact > prefix > substring", () => {
      const p = plan("mcp", 3, { observed });
      const sec = p?.sections.find((s) => s.title === SECTION_MATCHING_FILTERS);
      expect(sec?.options.map((o) => o.label)).toEqual([
        "toolNames:mcp", // exact value match
        "toolNames:mcp-search", // prefix
        "calledToolNames:web-mcp", // substring
      ]);
      expect(sec?.options[0]).toMatchObject({
        kind: "pattern",
        insert: "toolNames:mcp",
        detail: "Tool Names (Available)",
        replaceSpan: { from: 0, to: 3 },
      });
      // Free-text stays the primary path: Enter is unarmed (commits the text)
      // and the default-scope anchor is still offered.
      expect(p?.autoHighlight ?? false).toBe(false);
      expect(flattenOptions(p).map((o) => o.id)).toContain("scope:default");
      // Loaded columns only — no on-demand option fetch is triggered by typing.
      expect(p?.requestColumns).toBeUndefined();
    });

    it("prefers higher observed counts within the same match tier", () => {
      // `er` prefixes both level:ERROR (count 12) and a name value (count 3);
      // the count breaks the tie even though `name` precedes `level` in the
      // registry.
      const p = plan("er", 2, {
        observed: { ...OBSERVED, name: [{ value: "error-handler", count: 3 }] },
      });
      const sec = p?.sections.find((s) => s.title === SECTION_MATCHING_FILTERS);
      expect(sec?.options.map((o) => o.label)).toEqual([
        "level:ERROR",
        "name:error-handler",
      ]);
    });

    it("caps the section at three matches", () => {
      const p = plan("mcp", 3, {
        observed: {
          ...observed,
          name: [{ value: "mcp-router" }, { value: "run-mcp" }],
        },
      });
      const sec = p?.sections.find((s) => s.title === SECTION_MATCHING_FILTERS);
      expect(sec?.options).toHaveLength(3);
    });

    it("matches the whole coalesced run and quotes spaced values", () => {
      // Caret inside a two-word run: the match target is the logical phrase,
      // and the suggestion rewrites the WHOLE run — like the scope switches —
      // serializing the spaced value back to one quoted token.
      const p = plan("codex tu", 4, {
        observed: { ...OBSERVED, traceName: [{ value: "Codex Turn" }] },
      });
      const sec = p?.sections.find((s) => s.title === SECTION_MATCHING_FILTERS);
      expect(sec?.options[0]).toMatchObject({
        insert: 'traceName:"Codex Turn"',
        replaceSpan: { from: 0, to: 8 },
      });
    });

    it("scopes the rewrite to the free-text run, leaving existing filters alone", () => {
      const q = "level:ERROR mcp";
      const p = plan(q, q.length, { observed });
      const sec = p?.sections.find((s) => s.title === SECTION_MATCHING_FILTERS);
      expect(sec?.options[0]).toMatchObject({
        insert: "toolNames:mcp",
        replaceSpan: { from: 12, to: 15 },
      });
    });

    it("offers no matches for 1-char terms, negated terms, or unloaded/absent values", () => {
      // A 1-char term matches half the dataset — stay quiet.
      const short = plan("m", 1, { observed });
      expect(short?.sections.map((s) => s.title) ?? []).not.toContain(
        SECTION_MATCHING_FILTERS,
      );
      // A negated term is not a free-text run (and a positive rewrite would
      // invert the user's intent).
      const negated = plan("-mcp", 4, { observed });
      expect(negated?.sections.map((s) => s.title) ?? []).not.toContain(
        SECTION_MATCHING_FILTERS,
      );
      // toolNames not loaded (lazy column absent) → nothing to match.
      const unloaded = plan("mcp", 3);
      expect(unloaded?.sections.map((s) => s.title) ?? []).not.toContain(
        SECTION_MATCHING_FILTERS,
      );
      // Observed map still on its initial bulk load → no matches, no crash.
      const initial = plan("mcp", 3, { observed: undefined });
      expect(initial?.sections.map((s) => s.title) ?? []).not.toContain(
        SECTION_MATCHING_FILTERS,
      );
    });

    it("stays out of the value stage and of key positions inside existing filters", () => {
      // Caret in a value (`level:ER`) plans the value stage — no run, no section.
      const value = plan("level:ER", 8, { observed });
      expect(value?.stage).toBe("value");
      expect(value?.sections.map((s) => s.title)).not.toContain(
        SECTION_MATCHING_FILTERS,
      );
      // Caret in the key of an existing filter — a switcher, not a run.
      const key = plan("level:ERROR", 3, { observed });
      expect(key?.sections.map((s) => s.title)).not.toContain(
        SECTION_MATCHING_FILTERS,
      );
    });

    it("applyPick replaces the run and completes the filter at the end", () => {
      const p = plan("mcp", 3, { observed });
      const opt = flattenOptions(p).find((o) => o.id === "match:toolNames:mcp");
      expect(opt).toBeDefined();
      const r = applyPick(
        opt as Exclude<CompletionOption, { kind: "recent" | "preset" }>,
        "mcp",
        p!,
      );
      expect(r.next).toBe("toolNames:mcp ");
      expect(r.caret).toBe("toolNames:mcp ".length);
      expect(r.keepOpen).toBe(true);
    });

    it("suggests closed enum values from typed text before options load", () => {
      // Observation type and level are closed enums, so `generation` must
      // offer type:GENERATION even when the facet has not loaded (or the
      // project has no generations yet). Plural and prefix forms count.
      for (const typed of ["generation", "gen", "generations"]) {
        const p = plan(typed, typed.length, { observed: undefined });
        const labels =
          p?.sections
            .find((section) => section.title === SECTION_MATCHING_FILTERS)
            ?.options.map((option) => option.label) ?? [];
        expect(labels, typed).toContain("type:GENERATION");
        expect(p?.loading, typed).toBe(false);
      }

      const errors = plan("errors", 6, { observed: undefined });
      expect(flattenOptions(errors).map((option) => option.label)).toContain(
        "level:ERROR",
      );

      const picked = plan("generation", 10, { observed: undefined });
      const option = flattenOptions(picked).find(
        (candidate) => candidate.label === "type:GENERATION",
      );
      expect(option).toBeDefined();
      const applied = applyPick(
        option as Exclude<CompletionOption, { kind: "recent" | "preset" }>,
        "generation",
        picked!,
      );
      expect(applied.next).toBe("type:GENERATION ");

      // A value that is not a closed enum stays a loading row until the
      // facet arrives, rather than an empty "no suggestions" popover.
      const pending = plan("production", 10, { observed: undefined });
      expect(pending?.loading).toBe(true);
      expect(
        pending?.sections.find(
          (section) => section.title === SECTION_MATCHING_FILTERS,
        ),
      ).toBeUndefined();
      const loaded = plan("productions", 11);
      expect(
        loaded?.sections
          .find((section) => section.title === SECTION_MATCHING_FILTERS)
          ?.options.map((option) => option.label),
      ).toContain("environment:production");

      // The same catalog is copied from a view's static column options, so
      // a filter bar with no free-text lane (evaluator rule filters) offers
      // the value too.
      const registry = fieldRegistryFromColumns(
        [
          {
            name: "Type",
            id: "type",
            type: "stringOptions",
            internal: "type",
            options: [{ value: "GENERATION" }, { value: "SPAN" }],
          },
          {
            name: "Environment",
            id: "environment",
            type: "stringOptions",
            internal: "environment",
            options: [],
          },
        ],
        { id: "evaluationRules", allowFreeText: false },
      );
      const fromColumns = planInputCompletions(
        {
          input: "generations",
          caret: "generations".length,
          observed: undefined,
          recents: [],
          currentQueryText: "generations",
        },
        registry,
      );
      expect(
        flattenOptions(fromColumns).map((option) => option.label),
      ).toContain("type:GENERATION");
      expect(fromColumns?.loading).toBe(false);
    });

    it("ranks an observed value ahead of an unseen closed-enum value", () => {
      // `type:G` prefix-matches both the rows that exist (GENERATION) and
      // closed-enum values that do not (GUARDRAIL). Enter highlights the
      // first value, so the observed one has to lead.
      const p = plan("type:G", "type:G".length, {
        observed: { type: [{ value: "GENERATION", count: 4 }] },
      });
      expect(p?.autoHighlight).toBe(true);
      expect(flattenOptions(p)[0]).toMatchObject({
        kind: "value",
        value: "GENERATION",
      });
    });

    it("settles a failed facet load instead of leaving a loading row", () => {
      // A query that is no longer pending and returned no payload is settled
      // empty, not still loading. A bare word must not spin forever.
      expect(toObservedOptions(undefined, true)).toBeUndefined();
      const settled = toObservedOptions(undefined, false);
      expect(settled).toEqual({});
      const p = plan("production", "production".length, { observed: settled });
      expect(p?.loading).toBe(false);
    });
  });
});

describe("applyPick", () => {
  // Narrowing helper: applyPick only handles span-local options here.
  const spanLocal = (o: CompletionOption | undefined) =>
    o as Exclude<CompletionOption, { kind: "recent" | "preset" }>;

  it("replaces only the active value in a large incomplete group", () => {
    const values = Array.from(
      { length: 600 },
      (_, index) => `value-${String(index).padStart(3, "0")}`,
    );
    const query = `name:(${values.join(" OR ")}`;
    const activeValue = values[300]!;
    const from = query.indexOf(activeValue);
    const to = from + activeValue.length;
    const replacement = `${activeValue}-replacement`;
    const completion = plan(query, to, {
      observed: { name: [{ value: replacement }] },
    });
    expect(completion).toMatchObject({ from, to, keepOpenOnPick: true });
    const option = flattenOptions(completion).find(
      (candidate) =>
        candidate.kind === "value" && candidate.value === replacement,
    );
    expect(option).toBeDefined();
    const result = applyPick(spanLocal(option), query, completion!);
    expect(result.next).toBe(
      query.slice(0, from) + replacement + query.slice(to),
    );
  });

  it("preserves values and companions while completing a replacement key prefix", () => {
    const query = ':("first value" OR second OR third) level:ERROR';
    const completion = plan(query, 0);
    const prefix = flattenOptions(completion).find(
      (option) => option.kind === "field" && option.fieldId === "metadata.",
    );
    expect(prefix).toBeDefined();
    const result = applyPick(spanLocal(prefix), query, completion!);
    expect(result.next).toBe(`metadata.${query}`);
    expect(result.caret).toBe("metadata.".length);
    expect(result.keepOpen).toBe(true);
  });

  it("keeps the caret INSIDE the block after picking a numeric operator", () => {
    // LFE-10501 BUG A. Picking `>` for a numeric field must not append a
    // trailing space and jump the caret outside the filter — an operator
    // invites the value next, so the caret stays right after the symbol and the
    // next keystroke types the number into `latency:>`.
    const p = plan("latency:", 8);
    const gt = flattenOptions(p).find(
      (o) => o.kind === "operator" && o.label === ">",
    );
    expect(gt).toBeDefined();
    const result = applyPick(spanLocal(gt), "latency:", p!);
    expect(result.next).toBe("latency:>"); // no trailing space appended
    expect(result.caret).toBe(9); // caret sits right after `>`, inside the block
  });

  it("keeps the caret inside the block for datetime operators too", () => {
    const p = plan("startTime:", 10);
    const gte = flattenOptions(p).find(
      (o) => o.kind === "operator" && o.label === ">=",
    );
    expect(gte).toBeDefined();
    const result = applyPick(spanLocal(gte), "startTime:", p!);
    expect(result.next).toBe("startTime:>=");
    expect(result.caret).toBe(12);
  });

  it("keeps the caret inside a score-path block for its comparison operators", () => {
    const q = "scores.accuracy:";
    const p = plan(q, q.length);
    const lt = flattenOptions(p).find(
      (o) => o.kind === "operator" && o.label === "<",
    );
    expect(lt).toBeDefined();
    const result = applyPick(spanLocal(lt), q, p!);
    expect(result.next).toBe(`${q}<`);
    expect(result.caret).toBe(q.length + 1);
  });

  it("still appends a trailing space + jumps out when a VALUE completes the filter at end", () => {
    // Guard: the operator fix must not disturb the completes-at-end affordance
    // for value picks — `level:` + ERROR still lands `level:ERROR ` with the
    // caret AFTER the trailing space so the next filter starts outside the pill.
    const p = plan("level:", 6);
    const err = flattenOptions(p).find(
      (o) => o.kind === "value" && o.value === "ERROR",
    );
    expect(err).toBeDefined();
    const result = applyPick(spanLocal(err), "level:", p!);
    expect(result.next).toBe("level:ERROR ");
    expect(result.caret).toBe(12);
    expect(result.keepOpen).toBe(true);
  });

  it("keeps the caret put for an AND/NOT connective (trailing space already inserted)", () => {
    // AND/NOT already carry their own trailing space, so they were never the
    // BUG A case — assert the operator clause leaves them unchanged.
    const p = plan("level:ERROR N", 13);
    const not = flattenOptions(p).find(
      (o) => o.kind === "operator" && o.label === "NOT",
    );
    expect(not).toBeDefined();
    const result = applyPick(spanLocal(not), "level:ERROR N", p!);
    expect(result.next).toBe("level:ERROR NOT ");
    expect(result.caret).toBe("level:ERROR NOT ".length);
  });
});
