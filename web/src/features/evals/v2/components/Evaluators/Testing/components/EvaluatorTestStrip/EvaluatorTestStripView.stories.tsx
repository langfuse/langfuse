import type { Decorator } from "@storybook/nextjs-vite";
import { expect, fn, userEvent, within } from "storybook/test";

import preview from "../../../../../../../../../.storybook/preview";
import { createEvaluatorSetupStore } from "@/src/features/evals/v2/store/evaluatorSetupStore/evaluatorSetupStore";
import { EvaluatorSetupStoreProvider } from "@/src/features/evals/v2/store/evaluatorSetupStore/EvaluatorSetupStoreProvider";
import { EvaluatorTestStripView } from "./EvaluatorTestStripView";

function withSetupStore({ rawResultOpen = false } = {}): Decorator {
  const store = createEvaluatorSetupStore({
    initialEvaluator: null,
    mode: "create",
  });
  store.getState().actions.setRawResultOpen(rawResultOpen);
  return (Story) => (
    <EvaluatorSetupStoreProvider store={store}>
      <Story />
    </EvaluatorSetupStoreProvider>
  );
}

const meta = preview.meta({
  component: EvaluatorTestStripView,
  decorators: [withSetupStore()],
});

const baseArgs = {
  open: true,
  onOpenChange: fn(),
  testResult: null,
  isPending: false,
  disabledReason: null,
  onRunTest: fn(),
  executionTraceId: null,
  onOpenExecutionTrace: fn(),
};

const longReasoning =
  "The response identifies the duplicate charge and refunds the second one, which is what the customer asked for. The tone is empathetic and the resolution fields are clear. However, the reply states several details that are not in the input: the customer's name, the claim that both charges hit within five seconds, and a payment retry bug as the root cause. Presenting these as confirmed facts overstates certainty.";

/** Longer than a short note, yet three lines hold it in a wide strip. */
const reasoningThatFitsWhenWide =
  "The reply refunds the duplicate charge, which is what the customer asked for. It also names a root cause and a customer name that the input does not contain, so it presents guesses as facts. Tone and structure are fine, and the resolution fields are complete.";

export const Collapsed = meta.story({
  args: { ...baseArgs, open: false, state: { status: "empty" } },
});

export const CannotRun = meta.story({
  args: {
    ...baseArgs,
    open: false,
    state: { status: "empty" },
    disabledReason: "Select a model before running a test.",
  },
});

export const Running = meta.story({
  args: { ...baseArgs, isPending: true, state: { status: "running" } },
});

export const Score = meta.story({
  args: {
    ...baseArgs,
    executionTraceId: "trace-1",
    state: {
      status: "llm-success",
      score: "0.65",
      reasoning:
        "The reply refunds the duplicate charge but adds unverified details.",
    },
  },
});

export const LongReasoning = meta.story({
  args: {
    ...baseArgs,
    executionTraceId: "trace-1",
    state: { status: "llm-success", score: "0.65", reasoning: longReasoning },
  },
});

export const ScoreWithoutReasoning = meta.story({
  args: {
    ...baseArgs,
    state: { status: "llm-success", score: "billing", reasoning: null },
  },
});

export const CodeScores = meta.story({
  args: {
    ...baseArgs,
    state: {
      status: "code-success",
      scores: [
        {
          name: "exact_match",
          value: "true",
          comment: "Output equals the expected answer.",
        },
        { name: "length", value: "42", comment: null },
      ],
    },
  },
});

export const DecisionAnswers = meta.story({
  args: {
    ...baseArgs,
    executionTraceId: "trace-1",
    state: {
      status: "decision-success",
      results: [
        {
          questionId: "q1",
          scoreName: "topic",
          instructions: "Which topic best matches `input`?",
          type: "choice",
          choice: "billing",
          probabilities: { billing: 0.91, support: 0.09 },
          confidence: 0.91,
        },
        {
          questionId: "q2",
          scoreName: "customer_frustration",
          instructions: "How frustrated is the customer in `input`?",
          type: "score",
          score: 1.28,
          levels: ["Calm", "Frustrated but civil", "Very angry"],
          probabilities: { "0": 0.08, "1": 0.56, "2": 0.36 },
          confidence: 0.61,
        },
        {
          questionId: "q3",
          scoreName: "refund_request",
          instructions: "Does `input` request a refund?",
          type: "noul",
          probability: 0.87,
        },
      ],
    },
  },
});

export const RunError = meta.story({
  args: {
    ...baseArgs,
    state: {
      status: "run-error",
      message:
        "The model returned output that does not match the score format.",
    },
  },
});

export const RequestError = meta.story({
  args: {
    ...baseArgs,
    state: { status: "request-error", message: "The test request timed out." },
  },
});

export const RawOutput = meta.story({
  decorators: [withSetupStore({ rawResultOpen: true })],
  args: {
    ...baseArgs,
    executionTraceId: "trace-1",
    testResult: {
      success: true,
      result: {
        score: 0.65,
        reasoning: "The reply refunds the duplicate charge.",
      },
      durationMs: 1840,
    },
    state: {
      status: "llm-success",
      score: "0.65",
      reasoning: "The reply refunds the duplicate charge.",
    },
  },
});

export const ResizesWithArrowKeys = meta.story({
  name: "(Test) Resizes with arrow keys",
  decorators: [withSetupStore()],
  args: {
    ...baseArgs,
    state: { status: "llm-success", score: "0.65", reasoning: longReasoning },
  },
  // Narrow enough that the long reasoning needs more than three lines.
  render: (args) => (
    <div className="w-160">
      <EvaluatorTestStripView {...args} />
    </div>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const handle = canvas.getByRole("separator", {
      name: "Resize test result",
    });
    await expect(
      canvas.getByRole("button", { name: "Show more" }),
    ).toBeVisible();

    handle.focus();
    await userEvent.keyboard("{ArrowUp}");
    await expect(
      canvas.queryByRole("button", { name: "Show more" }),
    ).not.toBeInTheDocument();

    await userEvent.keyboard("{ArrowDown}");
    await expect(
      canvas.getByRole("button", { name: "Show more" }),
    ).toBeVisible();
  },
});

export const NoShowMoreWhenReasoningFits = meta.story({
  name: "(Test) No Show more when the reasoning fits",
  args: {
    ...baseArgs,
    state: {
      status: "llm-success",
      score: "0.65",
      reasoning: reasoningThatFitsWhenWide,
    },
  },
  render: (args) => (
    <div className="w-300">
      <EvaluatorTestStripView {...args} />
    </div>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText(reasoningThatFitsWhenWide)).toBeVisible();
    await expect(
      canvas.queryByRole("button", { name: "Show more" }),
    ).not.toBeInTheDocument();
  },
});

const agentTurnQuestions = [
  {
    scoreName: "final_answer_state",
    instructions:
      "Does the final answer state a specific fact (number, date, name) that no tool result supports?",
    probability: 0.03,
  },
  {
    scoreName: "agent_repeat_same",
    instructions:
      "Did the agent repeat the same tool call with the same arguments without new information?",
    probability: 0,
  },
  {
    scoreName: "final_answer_claim",
    instructions:
      "Does the final answer claim an action was completed that no tool call performed?",
    probability: 0,
  },
  {
    scoreName: "tool_call_return",
    instructions:
      "Did a tool call return an error or failure, and the agent carry on as if it succeeded?",
    probability: 0,
  },
  {
    scoreName: "tool_outputs_contain",
    instructions:
      "Did the tool outputs contain the specific information the final answer leaves out?",
    probability: 0,
  },
  {
    scoreName: "agent_use_tool",
    instructions:
      "Did the agent use a tool that doesn't fit the request, skipping a better-suited one?",
    probability: 0,
  },
];

export const ScrollsManyDecisionAnswers = meta.story({
  name: "(Test) Scrolls many decision answers",
  args: {
    ...baseArgs,
    executionTraceId: "trace-1",
    state: {
      status: "decision-success",
      results: agentTurnQuestions.map((question, index) => ({
        ...question,
        questionId: `q${index + 1}`,
        type: "noul" as const,
      })),
    },
  },
  // The test panel caps the strip's height; the answers scroll inside it.
  render: (args) => (
    <div className="flex h-120 w-160 flex-col">
      <EvaluatorTestStripView {...args} />
    </div>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    for (const { scoreName } of agentTurnQuestions) {
      await expect(canvas.getByText(scoreName)).toBeInTheDocument();
    }
    const results = canvas
      .getByText("final_answer_state")
      .closest("ul")?.parentElement;
    await expect(results?.scrollHeight ?? 0).toBeGreaterThan(
      results?.clientHeight ?? 0,
    );
  },
});
