import { TopicsTargetObject } from "@langfuse/shared";
import { render, screen } from "@testing-library/react";

import { TooltipProvider } from "@/src/components/ui/tooltip";
import { LayerProvider } from "@/src/context/LayerContext/LayerContext";
import { createEvaluatorSetupStore } from "@/src/features/evals/v2/store/evaluatorSetupStore/evaluatorSetupStore";
import { EvaluatorSetupStoreProvider } from "@/src/features/evals/v2/store/evaluatorSetupStore/EvaluatorSetupStoreProvider";
import { DecisionModelQuestionsEditor } from "./DecisionModelQuestionsEditor";

describe("DecisionModelQuestionsEditor", () => {
  it("offers examples that only name existing state keys", () => {
    const store = createEvaluatorSetupStore({
      initialEvaluator: null,
      initialType: "DECISION_MODEL",
      mode: "create",
    });
    store.getState().actions.addStateKey();
    store.getState().actions.setTargetObject(TopicsTargetObject);

    render(
      <TooltipProvider>
        <EvaluatorSetupStoreProvider store={store}>
          <DecisionModelQuestionsEditor />
        </EvaluatorSetupStoreProvider>
      </TooltipProvider>,
      { wrapper: LayerProvider },
    );

    expect(
      screen.getByRole("button", { name: /Does `input` request a refund\?/ }),
    ).toBeInTheDocument();
    expect(screen.queryByText(/`messages`/)).not.toBeInTheDocument();
  });
});
