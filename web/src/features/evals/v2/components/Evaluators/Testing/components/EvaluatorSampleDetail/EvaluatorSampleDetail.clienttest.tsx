import { TopicsTargetObject } from "@langfuse/shared";
import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { SampleObservation } from "@/src/features/evals/v2/components/Evaluators/Testing/components/SampleObservationSelectorBase/SampleObservationSelectorBase";

import { EvaluatorSampleDetail } from "./EvaluatorSampleDetail";

const mocks = vi.hoisted(() => ({
  useTraceSampleTranscript: vi.fn(),
}));

vi.mock("use-query-params", () => ({
  StringParam: {},
  useQueryParam: () => [null, vi.fn()],
}));

vi.mock("@/src/features/navigate-detail-pages/DetailPageListsProvider", () => ({
  useDetailPageLists: () => ({ setDetailPageList: vi.fn() }),
}));

vi.mock("@/src/features/traces/hooks/useTraceDetailData", () => ({
  useTraceDetailData: () => ({
    data: undefined,
    truncatedAtObservations: undefined,
    isPlaceholderData: false,
  }),
}));

vi.mock("@/src/features/evals/v2/hooks/useTraceMatchingObservationIds", () => ({
  useTraceMatchingObservationIds: () => null,
}));

vi.mock("@/src/features/evals/v2/hooks/useEvaluatorTraceSample", () => ({
  useTraceSampleTranscript: mocks.useTraceSampleTranscript,
}));

vi.mock("@/src/features/traces/components/TraceDetailBody", () => ({
  TraceDetailBody: () => <div data-testid="trace-detail-body" />,
}));

vi.mock("@/src/features/traces/contexts/TracePresentationProvider", () => ({
  TracePresentationProvider: ({ children }: { children: React.ReactNode }) =>
    children,
}));

const sampleObservation = {
  id: "obs-1",
  traceId: "trace-1",
  traceName: "Chat trace",
  name: "Chat trace",
  startTime: new Date("2026-01-01T00:00:00.000Z"),
} as unknown as SampleObservation;

describe("EvaluatorSampleDetail", () => {
  beforeEach(() => {
    mocks.useTraceSampleTranscript.mockReset();
  });

  it("renders the shared empty state with limit copy when the trace transcript exceeds the 1,000,000-character limit", () => {
    mocks.useTraceSampleTranscript.mockReturnValue({
      sourceObject: null,
      cutoff: false,
      isPending: false,
      unavailableReason: "too_large",
      error: null,
    });

    render(
      <EvaluatorSampleDetail
        projectId="project-1"
        targetObject={TopicsTargetObject}
        title="Sample trace"
        count="1 match"
        observations={[sampleObservation]}
        selectedObservationId={sampleObservation.id}
        pending={false}
        onSelect={vi.fn()}
        filter={[]}
        searchQuery={null}
        searchType={[]}
      />,
    );

    expect(
      screen.getByRole("heading", {
        level: 4,
        name: "This trace is too large to evaluate",
      }),
    ).toBeInTheDocument();
    expect(screen.getByText(/1,000,000 characters/i)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open docs" })).toBeInTheDocument();
    expect(screen.queryByTestId("trace-detail-body")).not.toBeInTheDocument();
  });

  it("renders the shared empty state when the trace has no messages", () => {
    mocks.useTraceSampleTranscript.mockReturnValue({
      sourceObject: null,
      cutoff: false,
      isPending: false,
      unavailableReason: "no_messages",
      error: null,
    });

    render(
      <EvaluatorSampleDetail
        projectId="project-1"
        targetObject={TopicsTargetObject}
        title="Sample trace"
        count="1 match"
        observations={[sampleObservation]}
        selectedObservationId={sampleObservation.id}
        pending={false}
        onSelect={vi.fn()}
        filter={[]}
        searchQuery={null}
        searchType={[]}
      />,
    );

    expect(
      screen.getByRole("heading", {
        level: 4,
        name: "This trace cannot be evaluated",
      }),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open docs" })).toBeInTheDocument();
    expect(screen.queryByTestId("trace-detail-body")).not.toBeInTheDocument();
  });
});
