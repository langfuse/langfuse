import { act, renderHook } from "@testing-library/react";
import { usePivotTable } from "@/src/features/widgets/chart-library/usePivotTable";
import { MAX_PIVOT_TABLE_DIMENSIONS } from "@/src/features/widgets/utils/pivot-table-utils";

function expectTable(
  visualization: ReturnType<typeof usePivotTable>["visualization"],
) {
  if (visualization.type !== "table") {
    throw new Error(`Expected a pivot table, received ${visualization.type}`);
  }
  return visualization;
}

describe("usePivotTable", () => {
  it("returns empty rows to its parent", () => {
    const { result } = renderHook(() => usePivotTable({ data: [] }));
    expect(expectTable(result.current.visualization).rows).toEqual([]);
  });

  it("preserves array and boolean dimension groups", () => {
    const data = [
      {
        dimension: undefined,
        time_dimension: undefined,
        metric: 12,
        tags: ["a", "b"],
        enabled: true,
      },
      {
        dimension: undefined,
        time_dimension: undefined,
        metric: 8,
        tags: ["c"],
        enabled: false,
      },
    ];
    const { result } = renderHook(() =>
      usePivotTable({
        data,
        config: { dimensions: ["tags", "enabled"], metrics: ["metric"] },
      }),
    );
    const table = expectTable(result.current.visualization);
    const labels = table.rows.map((row) => row.cells[0]?.value);
    expect(labels).toEqual(
      expect.arrayContaining(["a, b - true", "c - false"]),
    );
    expect(table.rows).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ emphasis: "subtotal" }),
        expect.objectContaining({ emphasis: "total" }),
      ]),
    );
  });

  it("sums nested numeric metrics", () => {
    const { result } = renderHook(() =>
      usePivotTable({
        data: [
          {
            dimension: "test",
            time_dimension: undefined,
            metric: [
              [10, 20],
              [30, 40],
            ],
          },
        ],
      }),
    );
    expect(expectTable(result.current.visualization).rows).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          cells: expect.arrayContaining([
            expect.objectContaining({ value: "100" }),
          ]),
        }),
      ]),
    );
  });

  it("shows an empty state when a pivot has more than two dimensions", () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const data = [
      {
        dimension: "quality",
        time_dimension: undefined,
        metric: 4,
        name: "quality",
        dataType: "NUMERIC",
        source: "API",
      },
    ];
    try {
      const { result } = renderHook(() =>
        usePivotTable({
          data,
          config: {
            dimensions: ["name", "dataType", "source"],
            metrics: ["metric"],
          },
        }),
      );
      expect(result.current.visualization).toEqual({
        type: "empty",
        message: `A pivot table supports at most ${MAX_PIVOT_TABLE_DIMENSIONS} dimensions.`,
      });
      expect(error).not.toHaveBeenCalled();
    } finally {
      error.mockRestore();
    }
  });

  it("retains controlled sorting", () => {
    const onSortChange = vi.fn();
    const { result } = renderHook(() =>
      usePivotTable({
        data: [],
        sortState: { column: "metric", order: "ASC" },
        onSortChange,
      }),
    );
    const column = expectTable(result.current.visualization).columns[1];
    if (!column || !("onSort" in column))
      throw new Error("Missing sortable column");
    expect(column.sort).toBe("asc");
    act(() => column.onSort?.());
    expect(onSortChange).toHaveBeenCalledWith(null);
  });
});
