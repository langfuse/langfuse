import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";

import { LayerProvider } from "@/src/context/LayerContext/LayerContext";
import {
  ScoreComparisonFilterPills,
  type ScoreComparisonPill,
} from "./ScoreComparisonFilterPills";

const groundedness: ScoreComparisonPill = {
  scoreName: "groundedness",
  comparisonName: "baseline",
  filter: {
    level: "trace",
    scoreKey: "groundedness-EVAL-NUMERIC",
    operator: "lower",
    comparisonExperimentId: "run-1",
  },
};

function renderPills(pills: ScoreComparisonPill[]) {
  const onRemove = vi.fn();
  render(
    <LayerProvider>
      <ScoreComparisonFilterPills pills={pills} onRemove={onRemove} />
    </LayerProvider>,
  );
  return onRemove;
}

it("names a remove button after its comparison", () => {
  const onRemove = renderPills([groundedness]);

  fireEvent.click(
    screen.getByRole("button", {
      name: "Remove Worse groundedness than baseline",
    }),
  );
  expect(onRemove).toHaveBeenCalledOnce();
  expect(onRemove).toHaveBeenCalledWith(groundedness.filter);
});

it("disambiguates identical comparisons by score level and source", () => {
  const observation: ScoreComparisonPill = {
    ...groundedness,
    filter: { ...groundedness.filter, level: "observation" },
  };
  const api: ScoreComparisonPill = {
    ...groundedness,
    filter: { ...groundedness.filter, scoreKey: "groundedness-API-NUMERIC" },
  };
  const onRemove = renderPills([groundedness, observation, api]);

  fireEvent.click(
    screen.getByRole("button", {
      name: "Remove Worse groundedness than baseline (observation, EVAL, numeric)",
    }),
  );
  expect(onRemove).toHaveBeenCalledOnce();
  expect(onRemove).toHaveBeenCalledWith(observation.filter);
  fireEvent.click(
    screen.getByRole("button", {
      name: "Remove Worse groundedness than baseline (trace, API, numeric)",
    }),
  );
  expect(onRemove).toHaveBeenCalledTimes(2);
  expect(onRemove).toHaveBeenLastCalledWith(api.filter);
});
