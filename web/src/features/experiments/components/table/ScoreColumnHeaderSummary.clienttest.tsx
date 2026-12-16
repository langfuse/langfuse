import { fireEvent, render, screen } from "@testing-library/react";
import { LayerProvider } from "@/src/context/LayerContext/LayerContext";
import { ScoreColumnHeaderSummary } from "./ScoreColumnHeaderSummary";
import { type ScoreColumnSummary } from "@/src/features/experiments/fns/summariseScoreColumn";

const numericSummary = ({
  baseline,
  comparison,
  delta,
  improved,
  regressed,
}: {
  baseline: number;
  comparison: number;
  delta: number;
  improved: number;
  regressed: number;
}): ScoreColumnSummary => ({
  itemCount: 3,
  baseline: { kind: "average", value: baseline, count: 3 },
  comparison: { kind: "average", value: comparison, count: 3 },
  delta,
  movement: {
    improved,
    regressed,
    unchanged: 0,
    changed: 0,
    notComparable: 0,
  },
});

describe("ScoreColumnHeaderSummary", () => {
  it("shows one comparison line per selected run without versus", () => {
    render(
      <ScoreColumnHeaderSummary
        label="# quality (eval)"
        dataType="NUMERIC"
        hasBaseline
        expanded
        comparisonNames={["candidate-a", "candidate-b"]}
        summaries={[
          numericSummary({
            baseline: 32.11,
            comparison: 44.03,
            delta: -11.92,
            improved: 1,
            regressed: 2,
          }),
          numericSummary({
            baseline: 32.11,
            comparison: 28.5,
            delta: 3.61,
            improved: 2,
            regressed: 0,
          }),
        ]}
      />,
    );

    expect(screen.getByText("32.11")).toBeInTheDocument();
    expect(screen.getByText("AVG")).toBeInTheDocument();
    expect(screen.getByText("44.03")).toBeInTheDocument();
    expect(screen.getByText("28.50")).toBeInTheDocument();
    expect(screen.queryByText(/versus/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/^vs /)).not.toBeInTheDocument();
    expect(screen.queryByText("candidate-a")).not.toBeInTheDocument();
    expect(screen.queryByText("Baseline")).not.toBeInTheDocument();
  });

  it("shows the per-page coverage behind an experiment comparison", async () => {
    render(
      <LayerProvider>
        <ScoreColumnHeaderSummary
          label="# quality (eval)"
          dataType="NUMERIC"
          hasBaseline
          expanded
          comparisonNames={["Candidate"]}
          summaries={[
            {
              itemCount: 4,
              baseline: { kind: "average", value: 0.55, count: 2 },
              comparison: { kind: "average", value: 0.25, count: 2 },
              delta: -0.2,
              movement: {
                improved: 0,
                regressed: 1,
                unchanged: 0,
                changed: 0,
                notComparable: 3,
              },
            },
          ]}
        />
      </LayerProvider>,
    );

    fireEvent.mouseEnter(screen.getByText("0.25"), { bubbles: true });

    const preview = await screen.findByLabelText("Preview");
    expect(preview).toHaveTextContent(/Items on this page\s*4/);
    expect(preview).toHaveTextContent(/Baseline items used\s*2/);
    expect(preview).toHaveTextContent(/Comparison items used\s*2/);
    expect(preview).toHaveTextContent(/Comparable items\s*1/);
  });

  it("hides aggregates when the page summary is collapsed", () => {
    render(
      <ScoreColumnHeaderSummary
        label="# quality (eval)"
        dataType="NUMERIC"
        hasBaseline
        expanded={false}
        comparisonNames={["candidate-a"]}
        summaries={[
          numericSummary({
            baseline: 32.11,
            comparison: 44.03,
            delta: -11.92,
            improved: 1,
            regressed: 2,
          }),
        ]}
      />,
    );

    expect(screen.getByText("quality (eval)")).toBeInTheDocument();
    expect(screen.queryByText("AVG")).not.toBeInTheDocument();
    expect(screen.queryByText("44.03")).not.toBeInTheDocument();
  });
});
