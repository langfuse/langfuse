import { fireEvent, render, renderHook, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { X } from "@langfuse/icons";

import { usePeekData } from "@/src/components/table/peek/hooks/usePeekData";
import { TraceDetailBody } from "@/src/features/traces/components/TraceDetailBody";

const { mockUseTraceDetailData, mockTrace, mockHeader } = vi.hoisted(() => ({
  mockUseTraceDetailData: vi.fn(),
  mockTrace: vi.fn((_props: unknown) => <div data-testid="trace-loading" />),
  mockHeader: vi.fn((_props: unknown) => <div data-testid="entity-header" />),
}));

vi.mock("@/src/features/traces/hooks/useTraceDetailData", () => ({
  useTraceDetailData: (args: unknown) => mockUseTraceDetailData(args),
}));

vi.mock("@/src/features/traces/components/Trace", () => ({
  Trace: (props: unknown) => mockTrace(props),
}));

vi.mock(
  "@/src/components/ObservabilityEntityDetailHeader/ObservabilityEntityDetailHeader",
  () => ({
    ObservabilityEntityDetailHeader: (props: unknown) => mockHeader(props),
  }),
);

describe("peek missing trace handling", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("silences 401 and 404 toasts in usePeekData", () => {
    mockUseTraceDetailData.mockReturnValue({ data: undefined });

    renderHook(() =>
      usePeekData({
        projectId: "proj-1",
        traceId: "trace-1",
      }),
    );

    expect(mockUseTraceDetailData).toHaveBeenCalledWith(
      expect.objectContaining({
        projectId: "proj-1",
        traceId: "trace-1",
        silenceNotFound: true,
      }),
    );
  });

  it("renders inline unavailable state with Retry in TraceDetailBody when trace is unavailable", () => {
    const onRetry = vi.fn();

    render(
      <TraceDetailBody
        trace={undefined}
        context="peek"
        rootIOStatus={undefined}
        unavailable={{ isRetrying: false, onRetry }}
        header={{
          variant: "peek",
          headerProps: {
            itemType: "TRACE",
            title: "trace-missing",
            actions: [
              {
                id: "close",
                type: "button",
                label: "Close",
                icon: X,
                pinned: true,
                onClick: vi.fn(),
              },
            ],
          },
        }}
      />,
    );

    expect(screen.getByTestId("entity-header")).toBeInTheDocument();
    expect(screen.queryByTestId("trace-loading")).not.toBeInTheDocument();
    expect(screen.getByText("This trace isn't available")).toBeInTheDocument();
    expect(
      screen.getByText("It may still be processing or was deleted."),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });
});
