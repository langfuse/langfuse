import { render, screen } from "@testing-library/react";

import { GenerationOutput } from "./GenerationOutput";
import { type PlaygroundRunResult } from "../types";

const mockContext = vi.hoisted(() => ({
  runs: [] as PlaygroundRunResult[],
}));

vi.mock("../context/PlaygroundProvider", () => ({
  usePlaygroundContext: () => ({
    output: "customer-generated output",
    outputReasoning: "",
    outputJson: '{"secret":"customer-generated output"}',
    outputError: null,
    addMessage: vi.fn(),
    outputToolCalls: [],
    scrollToMessage: vi.fn(),
    handleSubmit: vi.fn(),
    isStreaming: false,
    hasContent: true,
    runs: mockContext.runs,
  }),
}));

describe("GenerationOutput session recording privacy", () => {
  beforeEach(() => {
    mockContext.runs = [];
  });

  it("blocks generated output from PostHog session recordings", () => {
    render(<GenerationOutput />);

    expect(screen.getByText("customer-generated output")).toHaveClass(
      "ph-no-capture",
    );
  });

  it("blocks repeated-run output from PostHog session recordings", () => {
    mockContext.runs = [
      {
        index: 0,
        status: "completed",
        content: "first repeated output",
        toolCalls: [],
        latencyMs: 10,
      },
      {
        index: 1,
        status: "completed",
        content: "second repeated output",
        toolCalls: [],
        latencyMs: 12,
      },
    ];

    render(<GenerationOutput />);

    expect(screen.getByText("first repeated output")).toHaveClass(
      "ph-no-capture",
    );
  });
});
