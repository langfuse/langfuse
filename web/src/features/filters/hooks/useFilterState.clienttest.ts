import { renderHook } from "@testing-library/react";
import {
  decodeFiltersGeneric,
  encodeFiltersGeneric,
  type FilterState,
} from "@langfuse/shared";
import { applyCheckboxSelection } from "../lib/sidebar-filter-actions";
import { useQueryFilterState } from "./useFilterState";

const url = vi.hoisted(() => ({ filter: "" }));
vi.mock("use-query-params", async () => ({
  ...(await vi.importActual("use-query-params")),
  useQueryParam: (
    _name: string,
    codec: { decode: (value: string) => FilterState | undefined },
  ) => [codec.decode(url.filter), vi.fn()],
}));

describe("legacy prompt filter decoding", () => {
  it.each([
    ["type", "Type", "stringOptions", "chat"],
    ["type", "Type", "stringOptions", ""],
    ["labels", "Labels", "arrayOptions", "production"],
    ["tags", "Tags", "arrayOptions", ""],
  ] as const)(
    "preserves a sidebar empty selection for %s (%s, %s, %s)",
    (column, name, type, value) => {
      const filters = applyCheckboxSelection(
        {
          facets: [{ column, label: name, type: "categorical" }],
          columnDefinitions: [
            { id: column, name, type, options: [], internal: column },
          ],
          options: { [column]: [value] },
        },
        [],
        column,
        [],
      );
      url.filter = encodeFiltersGeneric(filters);
      const { result } = renderHook(() =>
        useQueryFilterState([], "prompts", "project"),
      );
      expect(result.current[0]).toEqual(
        decodeFiltersGeneric(url.filter).map((filter) => ({
          ...filter,
          column: name,
        })),
      );
    },
  );
});

describe("legacy filter value decoding", () => {
  it.each([
    ["100%", "100%"],
    ["%E0%A4", "%E0%A4"],
    ["100%25", "100%"],
    ["%2541", "%41"],
  ])("reads %s without dropping the next filter", (value, expected) => {
    url.filter = `metadata;stringObject;tag;=;${value},metadata;stringObject;source;=;web`;
    const { result } = renderHook(() =>
      useQueryFilterState([], "traces", "project"),
    );
    expect(result.current[0]).toEqual([
      expect.objectContaining({ key: "tag", value: expected }),
      expect.objectContaining({ key: "source", value: "web" }),
    ]);
  });
});

describe("legacy object key decoding", () => {
  it.each(["deployment region", "key;name", "%41"])(
    "decodes object key %s from a shared filter link",
    (key) => {
      url.filter = encodeFiltersGeneric([
        {
          column: "metadata",
          type: "stringObject",
          key,
          operator: "=",
          value: "value",
        },
      ]);
      const { result } = renderHook(() =>
        useQueryFilterState([], "traces", "project"),
      );
      expect(result.current[0]).toEqual([
        expect.objectContaining({ column: "Metadata", key }),
      ]);
    },
  );
});
