import { act, fireEvent, render, screen } from "@testing-library/react";
import { ScoreDataTypeEnum } from "@langfuse/shared";
import { describe, expect, it, vi } from "vitest";

import { LayerProvider } from "@/src/context/LayerContext/LayerContext";
import { createEvaluatorSetupStore } from "@/src/features/evals/v2/store/evaluatorSetupStore/evaluatorSetupStore";
import { EvaluatorSetupStoreProvider } from "@/src/features/evals/v2/store/evaluatorSetupStore/EvaluatorSetupStoreProvider";
import { EvaluatorSetupFooter } from "./EvaluatorSetupFooter";

describe("EvaluatorSetupFooter", () => {
  it("does not allow saving a code evaluator with client validation errors", () => {
    const store = createEvaluatorSetupStore({
      initialEvaluator: null,
      initialType: "CODE",
      mode: "create",
    });
    store.getState().actions.setName("Invalid code evaluator");

    render(
      <EvaluatorSetupStoreProvider store={store}>
        <EvaluatorSetupFooter
          initialSnapshot=""
          isEditing={false}
          isSaving={false}
          nameAIAssistanceAvailable={false}
          codeValidation={{ isValid: false, isPending: false }}
          fallbackDecisionModel={null}
          onClose={vi.fn()}
          onSave={vi.fn()}
        />
      </EvaluatorSetupStoreProvider>,
      { wrapper: LayerProvider },
    );

    expect(
      screen.getByRole("button", { name: "Create evaluator" }),
    ).toBeDisabled();
  });

  it("explains that empty prompt messages block evaluator creation", async () => {
    const store = createEvaluatorSetupStore({
      initialEvaluator: null,
      initialType: "LLM_AS_JUDGE",
      mode: "create",
    });
    store.getState().actions.setName("LLM evaluator");
    store.getState().actions.setPromptMessage(0, { role: "user", content: "" });

    render(
      <EvaluatorSetupStoreProvider store={store}>
        <EvaluatorSetupFooter
          initialSnapshot=""
          isEditing={false}
          isSaving={false}
          nameAIAssistanceAvailable={false}
          codeValidation={null}
          fallbackDecisionModel={null}
          onClose={vi.fn()}
          onSave={vi.fn()}
        />
      </EvaluatorSetupStoreProvider>,
      { wrapper: LayerProvider },
    );

    const createButton = screen.getByRole("button", {
      name: "Create evaluator",
    });
    expect(createButton).toBeDisabled();

    fireEvent.focus(createButton.parentElement!);
    expect(await screen.findByRole("tooltip")).toHaveTextContent(
      "Add content to every prompt message before saving.",
    );
  });

  it("explains that empty category names block evaluator creation", async () => {
    const store = createEvaluatorSetupStore({
      initialEvaluator: null,
      initialType: "LLM_AS_JUDGE",
      mode: "create",
    });
    store.getState().actions.setName("Categorical evaluator");
    store.getState().actions.setScoreOutput({
      dataType: ScoreDataTypeEnum.CATEGORICAL,
      scoreDescription: "Classify the response",
      reasoningDescription: "Explain the classification",
      choices: [{ label: "" }, { label: "" }],
      shouldAllowMultipleMatches: false,
      minValue: "",
      maxValue: "",
    });

    render(
      <EvaluatorSetupStoreProvider store={store}>
        <EvaluatorSetupFooter
          initialSnapshot=""
          isEditing={false}
          isSaving={false}
          nameAIAssistanceAvailable={false}
          codeValidation={null}
          fallbackDecisionModel={null}
          onClose={vi.fn()}
          onSave={vi.fn()}
        />
      </EvaluatorSetupStoreProvider>,
      { wrapper: LayerProvider },
    );

    const createButton = screen.getByRole("button", {
      name: "Create evaluator",
    });
    expect(createButton).toBeDisabled();

    fireEvent.focus(createButton.parentElement!);
    expect(await screen.findByRole("tooltip")).toHaveTextContent(
      "Category names cannot be empty.",
    );
  });

  it("shows an inline Saved confirmation after saving until the draft changes", () => {
    const store = createEvaluatorSetupStore({
      initialEvaluator: null,
      initialType: "CODE",
      mode: "edit",
    });
    store.getState().actions.setName("Code evaluator");
    const snapshot = JSON.stringify({
      name: "Code evaluator",
      description: null,
      definition: {
        type: "CODE",
        sourceCode: store.getState().sourceCode,
        sourceCodeLanguage: store.getState().sourceCodeLanguage,
      },
    });

    render(
      <EvaluatorSetupStoreProvider store={store}>
        <EvaluatorSetupFooter
          initialSnapshot={snapshot}
          isEditing
          isSaving={false}
          isRecentlySaved
          nameAIAssistanceAvailable={false}
          codeValidation={{ isValid: true, isPending: false }}
          fallbackDecisionModel={null}
          onClose={vi.fn()}
          onSave={vi.fn()}
        />
      </EvaluatorSetupStoreProvider>,
      { wrapper: LayerProvider },
    );

    expect(screen.getByRole("button", { name: "Saved" })).toBeDisabled();

    act(() => {
      store.getState().actions.setName("Updated code evaluator");
    });

    expect(screen.getByRole("button", { name: "Save changes" })).toBeEnabled();
  });
});
