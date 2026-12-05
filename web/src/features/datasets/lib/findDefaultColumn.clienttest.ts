import { findDefaultColumn } from "@/src/features/datasets/lib/findDefaultColumn";

const toColumns = (names: string[]) => names.map((name) => ({ name }));

describe("findDefaultColumn", () => {
  it("does not fall back to a column another field already uses", () => {
    const columns = toColumns(["id", "input", "expected_output"]);
    const input = findDefaultColumn(columns, "Input", 0);
    const expected = findDefaultColumn(columns, "Expected", 1, [input!]);
    const metadata = findDefaultColumn(columns, "Metadata", 2, [
      input!,
      expected!,
    ]);

    expect([input, expected, metadata]).toEqual([
      "input",
      "expected_output",
      undefined,
    ]);
    expect(
      findDefaultColumn(toColumns(["notes", "question"]), "Expected", 1, [
        "question",
      ]),
    ).toBeUndefined();
    // The positional fallback leaves a column named for another field to it.
    expect(
      findDefaultColumn(toColumns(["expected_output", "text"]), "Input", 0),
    ).toBeUndefined();
  });
});
