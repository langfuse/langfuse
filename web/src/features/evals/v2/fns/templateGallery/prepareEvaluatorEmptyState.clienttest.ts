import { EVALUATOR_EMPTY_STATE_DOCS_HREF } from "@/src/features/evals/v2/constants/evaluatorEmptyState";
import { prepareEvaluatorEmptyState } from "./prepareEvaluatorEmptyState";

describe("prepareEvaluatorEmptyState", () => {
  it("resolves observation starting points when trace evals are unavailable", () => {
    const emptyState = prepareEvaluatorEmptyState();

    expect(emptyState.docsHref).toBe(EVALUATOR_EMPTY_STATE_DOCS_HREF);
    expect(emptyState.startingPoints.map(({ key }) => key)).toEqual([
      "conversation-signals",
      "user-disagreement",
      "quality-criterion",
    ]);
  });

  it("replaces user-disagreement with agent-execution-quality when trace evals are available", () => {
    const emptyState = prepareEvaluatorEmptyState({
      traceEvalsAvailable: true,
    });

    expect(emptyState.startingPoints.map(({ key }) => key)).toEqual([
      "conversation-signals",
      "agent-execution-quality",
      "quality-criterion",
    ]);
  });
});
