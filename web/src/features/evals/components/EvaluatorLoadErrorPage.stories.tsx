import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect, fn, within } from "storybook/test";
import { EvaluatorLoadErrorPage } from "./EvaluatorLoadErrorPage";

const meta: Meta<typeof EvaluatorLoadErrorPage> = {
  title: "Features/Evals/EvaluatorLoadErrorPage",
  component: EvaluatorLoadErrorPage,
  parameters: {
    layout: "fullscreen",
  },
  args: {
    backHref: "/project/demo-project/evals",
    isRetrying: false,
    onRetry: fn(),
  },
};

export default meta;

type Story = StoryObj<typeof EvaluatorLoadErrorPage>;

export const TestNotFound: Story = {
  name: "(Test) Not Found",
  args: {
    error: { data: { httpStatus: 404, code: "NOT_FOUND" } },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      canvas.getByRole("heading", { name: "Evaluator not found" }),
    ).toBeInTheDocument();
    await expect(
      canvas.getByText("This evaluator doesn't exist or has been deleted."),
    ).toBeInTheDocument();
    await expect(
      canvas.getByRole("link", { name: "Back to evaluators" }),
    ).toHaveAttribute("href", "/project/demo-project/evals");
  },
};

export const TestAccessDenied: Story = {
  name: "(Test) Access Denied",
  args: {
    error: { data: { httpStatus: 403, code: "FORBIDDEN" } },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      canvas.getByRole("heading", { name: "Access denied" }),
    ).toBeInTheDocument();
    await expect(
      canvas.getByText("You don't have access to this evaluator."),
    ).toBeInTheDocument();
  },
};

export const TestLoadError: Story = {
  name: "(Test) Load Error",
  args: {
    error: { data: { httpStatus: 500, code: "INTERNAL_SERVER_ERROR" } },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      canvas.getByRole("heading", { name: "Couldn't load evaluator" }),
    ).toBeInTheDocument();
    await expect(
      canvas.getByRole("button", { name: "Retry" }),
    ).toBeInTheDocument();
  },
};
