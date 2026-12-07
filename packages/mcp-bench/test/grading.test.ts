import { describe, expect, it } from "vitest";
import {
  exact,
  numbersClose,
  setMatch,
  tolerant,
} from "../src/experiment/grading.ts";
import { parseAnswer } from "../src/runner/answer.ts";
import { z } from "zod";

describe("grading", () => {
  it("applies a 1% relative tolerance and an absolute floor near zero", () => {
    expect(numbersClose(100, 100.9)).toBe(true);
    expect(numbersClose(100, 101.5)).toBe(false);
    expect(numbersClose(0, 1e-12)).toBe(true);
    expect(
      tolerant({ cost: 2.0, model: "A" }, { cost: 2.01, model: " a " }).correct,
    ).toBe(true);
  });

  it("exact compares numbers strictly but strings loosely", () => {
    expect(exact({ count: 3 }, { count: 3 }).correct).toBe(true);
    expect(exact({ count: 3 }, { count: 3.01 }).correct).toBe(false);
    expect(exact({ tools: ["a", "b"] }, { tools: ["b", "a"] }).correct).toBe(
      false,
    );
  });

  it("setMatch ignores row order and reports missing, wrong and extra rows", () => {
    const key = (r: { k: string }) => r.k;
    expect(
      setMatch(
        [
          { k: "x", v: 1 },
          { k: "y", v: 2 },
        ],
        [
          { k: "Y", v: 2 },
          { k: "x", v: 1 },
        ],
        key,
      ).correct,
    ).toBe(true);
    const res = setMatch(
      [
        { k: "x", v: 1 },
        { k: "y", v: 2 },
      ],
      [
        { k: "x", v: 5 },
        { k: "z", v: 2 },
      ],
      key,
    );
    expect(res.correct).toBe(false);
    expect(res.detail).toBe("missing: y; wrong values: x; unexpected: z");
    expect(
      setMatch([{ k: "x" }], [{ k: "x" }, { k: "x" }], key).detail,
    ).toMatch(/duplicate/);
  });
});

describe("answer parsing", () => {
  const schema = z.object({ count: z.number() });
  it("takes the last fenced JSON block", () => {
    const text =
      'Draft:\n```json\n{"count": 1}\n```\nFinal:\n```json\n{"count": 2}\n```';
    expect(parseAnswer(text, schema)).toEqual({
      ok: true,
      value: { count: 2 },
    });
  });
  it("separates missing, invalid and off-schema answers", () => {
    expect(parseAnswer("I could not find it.", schema)).toEqual({
      ok: false,
      reason: "no fenced JSON block",
    });
    expect(parseAnswer("```json\n{count: 2}\n```", schema)).toEqual({
      ok: false,
      reason: "fenced block is not valid JSON",
    });
    expect(parseAnswer('```json\n{"count": "2"}\n```', schema).ok).toBe(false);
  });
});
