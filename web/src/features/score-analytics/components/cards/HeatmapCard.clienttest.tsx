import { render, screen } from "@testing-library/react";
import type { Mock } from "vitest";
import { HeatmapCard } from "./HeatmapCard";
import { useScoreAnalytics } from "../ScoreAnalyticsProvider";

vi.mock("../ScoreAnalyticsProvider", () => ({
  useScoreAnalytics: vi.fn(),
}));

const mockedUseScoreAnalytics = useScoreAnalytics as Mock;

function createMockContext({
  mode = "two",
  dataType = "CATEGORICAL",
  matchedCount = 0,
  cells = [],
}: {
  mode?: "single" | "two";
  dataType?: "NUMERIC" | "CATEGORICAL" | "BOOLEAN";
  matchedCount?: number;
  cells?: Array<{ row: number; col: number; value: number }>;
}) {
  return {
    data: {
      heatmap:
        cells.length > 0
          ? {
              cells,
              rows: 2,
              cols: 2,
              rowLabels: ["yes", "no"],
              colLabels: ["yes", "no"],
            }
          : null,
      metadata: {
        mode,
        dataType,
      },
      statistics: {
        score1: { total: 100, mean: null, std: null, mode: null, modePercentage: null },
        score2:
          mode === "two"
            ? { total: 20, mean: null, std: null, mode: null, modePercentage: null }
            : null,
        comparison:
          mode === "two"
            ? {
                matchedCount,
                pearsonCorrelation: null,
                spearmanCorrelation: null,
                mae: null,
                rmse: null,
                confusionMatrix: [],
              }
            : null,
      },
      samplingMetadata: {
        isSampled: false,
      },
    },
    isLoading: false,
    params: {
      projectId: "project-test",
      score1: { name: "user_disagrees", dataType, source: "EVAL" },
      ...(mode === "two"
        ? {
            score2: {
              name: "user_disagrees_manual_annotation",
              dataType,
              source: "ANNOTATION",
            },
          }
        : {}),
      fromTimestamp: new Date("2026-11-01T00:00:00.000Z"),
      toTimestamp: new Date("2026-12-01T00:00:00.000Z"),
      interval: { count: 1, unit: "day" },
    },
    getColorForScore: (scoreNumber: 1 | 2) =>
      scoreNumber === 1 ? "#6366f1" : "#ec4899",
  };
}

describe("HeatmapCard", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("explains why the confusion matrix is empty when two categorical scores have zero matched items", () => {
    mockedUseScoreAnalytics.mockReturnValue(
      createMockContext({ mode: "two", dataType: "CATEGORICAL", matchedCount: 0 }),
    );

    render(<HeatmapCard />);

    expect(screen.getByText("Confusion Matrix")).toBeInTheDocument();
    expect(
      screen.getByText("0 matched pairs showing agreement"),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        /No user_disagrees and user_disagrees_manual_annotation scores share the same trace, observation, or session yet\./,
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Score the same items with both to compare them\./),
    ).toBeInTheDocument();
  });

  it("explains why the numeric heatmap is empty when two numeric scores have zero matched items", () => {
    mockedUseScoreAnalytics.mockReturnValue(
      createMockContext({ mode: "two", dataType: "NUMERIC", matchedCount: 0 }),
    );

    render(<HeatmapCard />);

    expect(screen.getByText("Score Comparison Heatmap")).toBeInTheDocument();
    expect(
      screen.getByText(
        /No user_disagrees and user_disagrees_manual_annotation scores share the same trace, observation, or session yet\./,
      ),
    ).toBeInTheDocument();
  });

  it("keeps the single-score placeholder message in single-score mode", () => {
    mockedUseScoreAnalytics.mockReturnValue(
      createMockContext({ mode: "single", dataType: "CATEGORICAL" }),
    );

    render(<HeatmapCard />);

    expect(
      screen.getByText("Select a second score to view comparison heatmap"),
    ).toBeInTheDocument();
  });

  it("does not show the empty-comparison message when matched items exist", () => {
    mockedUseScoreAnalytics.mockReturnValue(
      createMockContext({
        mode: "two",
        dataType: "CATEGORICAL",
        matchedCount: 5,
        cells: [{ row: 0, col: 0, value: 5 }],
      }),
    );

    render(<HeatmapCard />);

    expect(
      screen.queryByText(/share the same trace, observation, or session yet/),
    ).not.toBeInTheDocument();
  });
});
