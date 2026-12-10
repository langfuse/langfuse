import type { Decorator } from "@storybook/nextjs-vite";

import preview from "../../../../../../.storybook/preview";
import { EvaluatorTestResult } from "@/src/features/evals/v2/components/Evaluators/Testing/components/EvaluatorTestResult/EvaluatorTestResult";
import { createEvaluatorSetupStore } from "@/src/features/evals/v2/store/evaluatorSetupStore/evaluatorSetupStore";
import { EvaluatorSetupStoreProvider } from "@/src/features/evals/v2/store/evaluatorSetupStore/EvaluatorSetupStoreProvider";
import { EvaluatorTestPanel } from "./EvaluatorTestPanel";
import { TestSection } from "./components/TestSection/TestSection";

const meta = preview.meta({ component: EvaluatorTestPanel });

function withSetupStore({ testPanelOpen = true } = {}): Decorator {
  const store = createEvaluatorSetupStore({
    initialEvaluator: null,
    mode: "create",
  });
  store.getState().actions.setTestPanelOpen(testPanelOpen);
  return (Story) => (
    <EvaluatorSetupStoreProvider store={store}>
      <Story />
    </EvaluatorSetupStoreProvider>
  );
}

const sampleSelector = (
  <div className="bg-card rounded-md border p-4">
    <p>Sample observation</p>
    <p className="text-muted-foreground text-sm">
      checkout-assistant · generation
    </p>
  </div>
);

const testSection = (testResult: unknown = null) => (
  <TestSection
    content={
      <div className="bg-card rounded-md border p-4">
        {testResult ? "Test result" : "Ready to test"}
      </div>
    }
  />
);

export const ReadyToTest = meta.story({
  decorators: [withSetupStore()],
  args: {
    sampleSelector,
    testSection: testSection(),
  },
});

export const SuccessfulResult = meta.story({
  decorators: [withSetupStore()],
  args: {
    sampleSelector,
    testSection: testSection({
      result: {
        score: 0.9,
        reasoning: "The answer is factually correct and directly supported.",
      },
      executionTraceId: "trace-evaluator-execution",
    }),
  },
});

export const Collapsed = meta.story({
  decorators: [withSetupStore({ testPanelOpen: false })],
  args: {
    sampleSelector,
    testSection: testSection(),
  },
});

const transcript = Array.from({ length: 12 }, (_, index) => ({
  role: index % 2 ? "assistant" : "user",
  parts: [{ type: "text", text: `Message ${index + 1}. `.repeat(40) }],
}));

export const PinnedLargeResult = meta.story({
  parameters: { layout: "fullscreen" },
  decorators: [withSetupStore()],
  args: {
    pinTestSection: true,
    sampleSelector,
    testSection: (
      <EvaluatorTestResult
        rawOpen={false}
        state={{
          status: "llm-success",
          score: "support_request",
          reasoning:
            "The user asks for help resetting their Wi-Fi password. ".repeat(8),
        }}
        testResult={{
          variables: [
            { var: "input", value: transcript },
            { var: "retrieved_reference_documents", value: transcript },
            { var: "output", value: "Open the router settings page." },
          ],
        }}
      />
    ),
  },
});
