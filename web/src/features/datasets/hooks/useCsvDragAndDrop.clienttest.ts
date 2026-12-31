import { act, renderHook } from "@testing-library/react";
import { expect, it } from "vitest";
import type { CsvColumnPreview, FieldMapping } from "../lib/csv/types";
import { isSchemaField } from "../lib/csv/helpers";
import { useCsvDragAndDrop } from "./useCsvDragAndDrop";
import { useCsvMapping } from "./useCsvMapping";

it("moves a CSV column only when the full schema target is valid", () => {
  const column: CsvColumnPreview = {
    name: "value",
    samples: ["abc"],
    inferredType: "string",
  };
  const { result } = renderHook(() => {
    const mapping = useCsvMapping({
      preview: { columns: [column] },
      inputSchemaKeys: ["user", "user:id", ""],
      expectedOutputSchemaKeys: ["answer", "answer:en:short"],
    });
    const { handleDragEnd } = useCsvDragAndDrop({
      handlers: {
        onAddToInputColumn: () => mapping.addColumnToInput(column),
        onAddToExpectedColumn: () => mapping.addColumnToExpectedOutput(column),
        onAddToMetadataColumn: () => mapping.addColumnToMetadata(column),
        onAddToInputSchemaKey: (key, col) => mapping.addColumnToInput(col, key),
        onAddToExpectedSchemaKey: (key, col) =>
          mapping.addColumnToExpectedOutput(col, key),
        onRemoveFromAllMappings: mapping.removeColumnFromAll,
      },
    });
    return { mapping, handleDragEnd };
  });

  const columnsFor = (field: FieldMapping, key: string) =>
    isSchemaField(field)
      ? field.entries.find((entry) => entry.key === key)?.columns
      : undefined;

  const drop = (id: string, fromCardId = "csv-columns") =>
    act(() => {
      result.current.handleDragEnd({
        activatorEvent: new Event("pointerdown"),
        active: {
          id: column.name,
          data: { current: { column, fromCardId } },
          rect: { current: { initial: null, translated: null } },
        },
        over: {
          id,
          rect: new DOMRect(),
          disabled: false,
          data: { current: {} },
        },
        collisions: [],
        delta: { x: 0, y: 0 },
      });
    });

  drop("input:user:id");
  expect(columnsFor(result.current.mapping.input, "user:id")).toEqual([column]);
  expect(columnsFor(result.current.mapping.input, "user")).toEqual([]);

  drop("input:", "mapped");
  expect(columnsFor(result.current.mapping.input, "user:id")).toEqual([column]);
  drop("foo:bar", "mapped");
  expect(columnsFor(result.current.mapping.input, "user:id")).toEqual([column]);

  drop("expectedOutput:answer:en:short", "mapped");
  expect(columnsFor(result.current.mapping.input, "user:id")).toEqual([]);
  expect(columnsFor(result.current.mapping.expectedOutput, "answer")).toEqual(
    [],
  );
  expect(
    columnsFor(result.current.mapping.expectedOutput, "answer:en:short"),
  ).toEqual([column]);
});
