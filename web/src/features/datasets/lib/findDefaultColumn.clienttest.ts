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

  it("still matches by name when the file has fewer columns than the field index", () => {
    // Input skips `expected_output`, so Expected has to pick it up even though
    // the file has only one column.
    expect(
      findDefaultColumn(toColumns(["expected_output"]), "Input", 0),
    ).toBeUndefined();
    expect(
      findDefaultColumn(toColumns(["expected_output"]), "Expected", 1),
    ).toBe("expected_output");
    expect(
      findDefaultColumn(toColumns(["question", "metadata"]), "Metadata", 2, [
        "question",
      ]),
    ).toBe("metadata");
    expect(
      findDefaultColumn(toColumns(["notes"]), "Expected", 1),
    ).toBeUndefined();
  });
});
