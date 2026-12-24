import { describe, expect, it } from "vitest";

import {
  deepParseJson,
  deepParseJsonIterative,
  parseJsonPrioritised,
} from "./json";

// Focused on the precision path (UNSAFE_NUMBER_PATTERN hit -> source-access
// reviver). Complementary coverage elsewhere: basic parseJsonPrioritised
// semantics incl. invalid JSON and a bare unsafe integer live in
// web/src/__tests__/server/zod.servertest.ts; unsafe integers in nested
// objects/arrays via deepParseJson live in the "Number precision (issue
// #6628)" block of web/src/__tests__/json-utils.clienttest.ts.
//
// All JSON documents are built as literal strings so big integers stay exact
// digit text: a JS numeric literal in this file would itself be rounded to a
// double before the parser under test ever sees it.
describe("parseJsonPrioritised precision path", () => {
  it("keeps a 13+ digit but double-safe integer as a number", () => {
    // Trips the UNSAFE_NUMBER_PATTERN heuristic (13 digits), but round-trips
    // losslessly — must stay numeric, not become a string.
    expect(parseJsonPrioritised('{"ts": 1721001600000}')).toEqual({
      ts: 1721001600000,
    });
  });

  it("resolves safe scientific notation to a number and keeps overflow exact", () => {
    expect(parseJsonPrioritised('{"a": 1e3}')).toEqual({ a: 1000 });
    expect(parseJsonPrioritised('{"a": 1e500}')).toEqual({ a: "1e500" });
  });

  it("preserves decimals with more significant digits than a double", () => {
    const result = parseJsonPrioritised(
      '{"pi": 3.14159265358979323846}',
    ) as any;
    expect(result.pi).toBe("3.14159265358979323846");
  });

  it("parses docs that only trip the heuristic via string content", () => {
    // Base64 payloads and ISO timestamps contain digit-e sequences and long
    // digit runs inside strings; numbers elsewhere must stay untouched.
    const result = parseJsonPrioritised(
      '{"blob": "aGVsbG8e9wORLD3e", "at": "2026-07-15T12:00:00.123456Z", "n": 5}',
    ) as any;
    expect(result.blob).toBe("aGVsbG8e9wORLD3e");
    expect(result.at).toBe("2026-07-15T12:00:00.123456Z");
    expect(result.n).toBe(5);
  });

  it("keeps last duplicate key like native JSON.parse", () => {
    // lossless-json threw on duplicate keys, so docs with an unsafe number
    // stayed raw strings while docs without one parsed (fast path). Native
    // parsing makes both paths consistently last-wins.
    expect(parseJsonPrioritised('{"a": 1, "a": 9223372036854775807}')).toEqual({
      a: "9223372036854775807",
    });
  });
});

describe.each([
  ["recursive", deepParseJson],
  ["iterative", deepParseJsonIterative],
] as const)("%s object size limits", (_name, parse) => {
  it("parses eligible siblings of an oversized JSON string", () => {
    const oversized = JSON.stringify({ text: "x".repeat(523_000) });
    const input = {
      oversized,
      details: '{"ok":true}',
      python: "{'enabled': True}",
    };

    const result = parse(input) as Record<string, unknown>;
    expect(result.details).toEqual({ ok: true });
    expect(result.python).toEqual({ enabled: true });
    expect(result.oversized).toBe(oversized);
  });

  it("keeps the aggregate limit for individually eligible fields", () => {
    const field = JSON.stringify({ text: "x".repeat(260_000) });
    const input = { first: field, second: field };

    expect(parse(input)).toBe(input);
    expect(input.first).toBe(field);
    expect(input.second).toBe(field);
  });

  it("keeps wide containers opaque even when their leaves are small", () => {
    const first = '{"ok":true}';
    const input: unknown[] = Array(1_000_000).fill(0);
    input[0] = first;

    expect(parse(input)).toBe(input);
    expect(input[0]).toBe(first);
  });

  it("counts encoded object fields once across nested decoding", () => {
    const payload = "x".repeat(260_000);
    const input = {
      json: JSON.stringify({ nested: JSON.stringify({ payload }) }),
    };

    const result = parse(input, { maxDepth: 5 }) as {
      json: { nested: { payload: string } };
    };
    expect(typeof result.json.nested).toBe("object");
    expect(result.json.nested.payload).toBe(payload);
  });

  it("preserves nested decoding of root strings below the size limit", () => {
    const payload = "x".repeat(260_000);
    const input = JSON.stringify({ json: JSON.stringify({ payload }) });

    expect(parse(input)).toEqual({ json: { payload } });
  });

  it("preserves root string parsing above the object size limit", () => {
    const payload = "x".repeat(523_000);
    expect(parse(JSON.stringify({ payload }))).toEqual({ payload });
  });
});

describe.each([
  ["recursive", deepParseJson],
  ["iterative", deepParseJsonIterative],
] as const)("%s Python dict literals", (_name, parse) => {
  it.each([
    ["'", ""],
    ["'", "\\"],
    ['"', ""],
    ['"', "\\"],
  ])(
    "bounds parsing of unterminated %s strings with suffix %s",
    (quote, suffix) => {
      // Stay below the Python fallback's root-string limit, including when a
      // dangling escape follows the repeated escaped quotes.
      const input =
        "{'value': " + quote + ("\\" + quote).repeat(499_990) + suffix;
      const start = performance.now();
      const result = parse(input);
      const elapsed = performance.now() - start;

      expect(result).toBe(input);
      // A linear pass takes milliseconds; leave ample headroom for slow CI.
      expect(elapsed).toBeLessThan(1_000);
    },
  );

  it("converts True/False/None outside strings", () => {
    expect(parse("{'a': True, 'b': [False, None]}")).toEqual({
      a: true,
      b: [false, null],
    });
  });

  it("leaves True/False/None inside string values untouched", () => {
    expect(
      parse("{'msg': 'None of the above', 'q': 'True or False?', 'ok': True}"),
    ).toEqual({ msg: "None of the above", q: "True or False?", ok: true });
  });

  it("does not end a string at an escaped quote", () => {
    expect(parse(`{"msg": "quote \\" None", 'ok': True}`)).toEqual({
      msg: 'quote " None',
      ok: true,
    });
  });

  it("leaves True/False/None inside double-quoted strings and keys untouched", () => {
    expect(parse(`{"msg": "None", 'True': 'x', 'f': False}`)).toEqual({
      msg: "None",
      True: "x",
      f: false,
    });
  });
});
