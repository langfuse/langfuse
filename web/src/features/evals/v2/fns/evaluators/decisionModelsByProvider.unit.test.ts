import { LLMAdapter } from "@langfuse/shared";
import { expect, it } from "vitest";

import { decisionModelsByProvider } from "./decisionModelsByProvider";

it("lists the default models served by each TypeSafe upstream", () => {
  const connection = {
    adapter: LLMAdapter.TypeSafe,
    customModels: [],
    withDefaultModels: true,
  };

  expect(
    Object.fromEntries(
      decisionModelsByProvider([
        { ...connection, provider: "typesafe", baseURL: null },
        {
          ...connection,
          provider: "decision-models",
          baseURL: "https://api.decisionmodels.io/v1",
        },
      ]),
    ),
  ).toEqual({
    typesafe: ["jev-latest"],
    "decision-models": ["reax-1.5"],
  });
});
