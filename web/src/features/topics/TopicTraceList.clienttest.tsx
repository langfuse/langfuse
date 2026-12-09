import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { TopicTraceList } from "./TopicTraceList";

vi.mock("@/src/hooks/useElementSize", () => ({
  useElementSize: () => [vi.fn(), { width: 640, height: 320 }],
}));

vi.mock("@/src/features/events/hooks/useReadPath", () => ({
  useReadPath: () => ({ isV4: true }),
}));

const emptyTraces = {
  rows: [],
  isLoading: false,
  isLoadingMore: false,
  error: null,
  hasMore: false,
  loadMore: vi.fn(),
};

const peekView = {
  itemType: "TRACE" as const,
  tableName: "topics-traces",
  isV4: true,
  detailNavigationKey: "topics-traces",
  openPeek: vi.fn(),
  closePeek: vi.fn(),
  resolveDetailNavigationPath: () => "/traces",
};

describe("TopicTraceList empty state", () => {
  it("renders a Clear filters button when onClearFilters is provided and invokes it on click", () => {
    const onClearFilters = vi.fn();
    render(
      <TopicTraceList
        projectId="project"
        title="Matching traces"
        traces={emptyTraces}
        totalCount={null}
        peekView={peekView}
        emptyMessage="No matches."
        onClearFilters={onClearFilters}
      />,
    );

    expect(screen.getByText("No matches.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
    expect(onClearFilters).toHaveBeenCalledTimes(1);
  });

  it("omits Clear filters when onClearFilters is not provided", () => {
    render(
      <TopicTraceList
        projectId="project"
        title="All traces"
        traces={emptyTraces}
        totalCount={0}
        peekView={peekView}
      />,
    );

    expect(screen.getByText("No trace summaries.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Clear filters" })).toBeNull();
  });
});
