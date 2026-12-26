import { matchPatternFor } from "@/src/features/models/fns/matchPatternFor";

// Postgres reads the leading (?i) as an embedded option; JS takes it as a flag.
const toJsRegExp = (pattern: string) =>
  new RegExp(pattern.replace(/^\(\?i\)/, ""), "i");

describe("matchPatternFor", () => {
  it("matches exactly the model name, even with regex metacharacters", () => {
    const names = [
      "claude-sonnet-4-5[1m]",
      "gpt-4.1",
      "my-model (beta)",
      "gpt-4o+tools",
      "a*b?c|d^e$f",
      String.raw`back\slash`,
      "org/model{2}",
    ];

    for (const name of names) {
      const regex = toJsRegExp(matchPatternFor(name));
      expect(regex.test(name)).toBe(true);
      expect(regex.test(name.toUpperCase())).toBe(true);
    }

    expect(toJsRegExp(matchPatternFor("gpt-4.1")).test("gpt-401")).toBe(false);
  });
});
