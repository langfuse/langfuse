import { fireEvent, render, renderHook, screen } from "@testing-library/react";
import { getCoreRowModel, useReactTable } from "@tanstack/react-table";
import { describe, expect, it, vi } from "vitest";
import { LayerProvider } from "@/src/context/LayerContext/LayerContext";
import { DataTablePagination } from "./DataTablePagination";

vi.mock("@/src/features/posthog-analytics/usePostHogClientCapture", () => ({
  usePostHogClientCapture: () => vi.fn(),
}));

function renderPagination() {
  const { result } = renderHook(() =>
    useReactTable({
      columns: [],
      data: [],
      getCoreRowModel: getCoreRowModel(),
      manualPagination: true,
      pageCount: 12,
      initialState: { pagination: { pageIndex: 6, pageSize: 10 } },
    }),
  );
  render(
    <LayerProvider>
      <DataTablePagination table={result.current} isLoading={false} />
    </LayerProvider>,
  );
  return result.current;
}

describe("DataTablePagination page input", () => {
  it("keeps the current page when an empty input loses focus", () => {
    const table = renderPagination();
    const input = screen.getByRole("spinbutton");
    fireEvent.change(input, { target: { value: "" } });
    fireEvent.blur(input);

    expect(table.getState().pagination.pageIndex).toBe(6);
    expect(input).toHaveValue(7);
  });

  it("rejects a fractional page and still accepts the last page", () => {
    const table = renderPagination();
    const input = screen.getByRole("spinbutton");
    fireEvent.change(input, { target: { value: "2.5" } });
    fireEvent.keyDown(input, { key: "Enter" });

    expect(table.getState().pagination.pageIndex).toBe(6);
    expect(input).toHaveValue(7);

    fireEvent.change(input, { target: { value: "12" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(table.getState().pagination.pageIndex).toBe(11);
    expect(input).toHaveAccessibleName("Page number");
  });
});
