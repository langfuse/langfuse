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

  it("keeps escapes that JSON requires, so exported JSON input stays valid", () => {
    // Stored input as an ensure_ascii producer writes it: ANSI codes, an
    // escaped quote and non-ASCII text all as \uXXXX.
    const stored = String.raw`{"log":"\u001b[31mError","quote":"\u0022hi\u0022","text":"\u3053\u3093"}`;

    const csvCell = stringifyForCsv(stored);
    const jsonlInput = JSON.parse(stringify({ input: stored })).input;

    for (const exported of [csvCell, jsonlInput]) {
      expect(JSON.parse(exported)).toEqual({
        log: "\u001b[31mError",
        quote: '"hi"',
        text: "こん",
      });
      expect(exported).toContain("こん");
    }
  });

  it("falls back to stringify for non-string data", () => {
    const data = { count: BigInt(42), key: "value" };
    const result = stringifyForCsv(data);
    const parsed = JSON.parse(result);
    expect(parsed.count).toBe(42);
    expect(parsed.key).toBe("value");
  });
});
