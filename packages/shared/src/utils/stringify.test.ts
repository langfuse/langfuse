import { describe, it, expect } from "vitest";
import { stringify, stringifyForCsv } from "./stringify";

describe("stringify", () => {
  it("serializes bigint values as numbers", () => {
    const data = { count: BigInt(42) };
    const result = stringify(data);
    expect(JSON.parse(result).count).toBe(42);
  });

  it("uses pretty-print for comments key", () => {
    const data = { text: "hello" };
    const result = stringify(data, "comments");
    expect(result).toContain("\n");
  });

  it("preserves non-unicode escape sequences", () => {
    const data = { text: 'line1\\nline2\\t"quoted"' };
    const result = stringify(data);
    const parsed = JSON.parse(result);
    expect(parsed.text).toBe('line1\\nline2\\t"quoted"');
  });

  it("applies an explicit indent when provided", () => {
    const data = { text: "hello" };
    const result = stringify(data, undefined, 2);
    expect(result).toContain("\n");
    expect(result).toContain('  "text": "hello"');
  });

  it("decodes unicode escapes while keeping an explicit indent (trace download)", () => {
    // Mirrors the trace-download payload shape: input is a stringified JSON
    // blob whose Japanese characters were escaped by Python ensure_ascii=True.
    const data = {
      observations: [
        { input: '{"text": "\\u3053\\u3093\\u306b\\u3061\\u306f"}' },
      ],
    };
    const result = stringify(data, undefined, 2);
    expect(result).toContain("\n"); // pretty-printed
    expect(result).toContain("こんにちは"); // decoded, not こ...
    expect(result).not.toContain("\\u3053");
  });
});

describe("stringifyForCsv", () => {
  it("returns plain strings without JSON encoding", () => {
    const result = stringifyForCsv('line1\\nline2,"quoted"');
    expect(result).toBe('line1\\nline2,"quoted"');
  });

  it("falls back to stringify for non-string data", () => {
    const data = { count: BigInt(42), key: "value" };
    const result = stringifyForCsv(data);
    const parsed = JSON.parse(result);
    expect(parsed.count).toBe(42);
    expect(parsed.key).toBe("value");
  });
});

describe("JSON text in exports", () => {
  // `input` / `output` are exported as the raw JSON text from ClickHouse.
  const viaJson = (stored: string) =>
    JSON.parse(stringify({ input: stored })).input as string;
  const viaCsv = (stored: string) => stringifyForCsv(stored);

  it.each([
    ["an ANSI color code", { log: "\u001b[31mError" }],
    ["literal \\u001b text", { log: "\\u001b" }],
  ])("keeps the JSON valid for %s", (_name, value) => {
    const stored = JSON.stringify(value);
    expect(JSON.parse(viaJson(stored))).toEqual(value);
    expect(JSON.parse(viaCsv(stored))).toEqual(value);
  });

  it("keeps \\u0022 and \\u005c escapes", () => {
    const stored = '{"q": "a\\u0022b\\u005cc"}';
    expect(JSON.parse(viaJson(stored))).toEqual({ q: 'a"b\\c' });
    expect(JSON.parse(viaCsv(stored))).toEqual({ q: 'a"b\\c' });
  });

  it.each([
    [
      "non-ASCII next to a kept escape",
      '{"q": "\\u3053\\u3093\\u001b"}',
      '{"q": "こん\\u001b"}',
    ],
    [
      "a surrogate pair next to a kept escape",
      '{"q": "\\ud83d\\ude00\\u001b"}',
      '{"q": "😀\\u001b"}',
    ],
    [
      "the 0x1f / 0x20 boundary",
      '{"q": "\\u001f\\u0020"}',
      '{"q": "\\u001f "}',
    ],
    ["uppercase hex", '{"q": "\\u005C\\u001B"}', '{"q": "\\u005C\\u001B"}'],
    [
      "three backslashes before a kept escape",
      '{"q": "\\\\\\u0022"}',
      '{"q": "\\\\\\u0022"}',
    ],
    [
      "a lone high surrogate before a kept escape",
      '{"q": "\\ud83d\\u0022"}',
      '{"q": "\\ud83d\\u0022"}',
    ],
    [
      "invalid hex before an escape",
      '{"q": "\\\\uZZ\\u00e9"}',
      '{"q": "\\\\uZZé"}',
    ],
  ])("handles %s", (_name, stored, expected) => {
    expect(() => JSON.parse(expected)).not.toThrow();
    expect(viaCsv(stored)).toBe(expected);
    expect(viaJson(stored)).toBe(expected);
  });
});
