import { expect, fn, userEvent, within } from "storybook/test";

import preview from "../../../../.storybook/preview";
import { InlineErrorState } from "./InlineErrorState";

const meta = preview.meta({
  component: InlineErrorState,
});

export const Default = meta.story({
  args: {
    onRetry: fn(),
  },
});

export const WithDescription = meta.story({
  args: {
    message: "Couldn't load scores",
    description: "Scores are temporarily unavailable. Try again in a moment.",
    onRetry: fn(),
  },
});

export const WithoutRetry = meta.story({
  args: {
    message: "Couldn't load metrics",
  },
});

export const Retrying = meta.story({
  args: {
    message: "Couldn't load scores",
    onRetry: fn(),
    isRetrying: true,
  },
});

export const LongMessage = meta.story({
  parameters: {
    controls: { disable: true },
  },
  render: () => (
    <div className="flex flex-col gap-4">
      <div className="w-56">
        <InlineErrorState
          message="Couldn't load evaluation scores for this row because the query timed out"
          onRetry={() => undefined}
        />
      </div>
      <div className="w-64">
        <InlineErrorState
          message="Couldn't load filter options"
          description="You can still type a filter value manually."
          onRetry={() => undefined}
        />
      </div>
    </div>
  ),
});

export const VariantMatrix = meta.story({
  parameters: {
    controls: { disable: true },
  },
  render: () => (
    <div className="flex flex-col items-start gap-3">
      <InlineErrorState onRetry={() => undefined} />
      <InlineErrorState
        message="Couldn't load scores"
        description="Scores are temporarily unavailable. Try again in a moment."
        onRetry={() => undefined}
      />
      <InlineErrorState
        message="Couldn't load scores"
        onRetry={() => undefined}
        isRetrying
      />
      <InlineErrorState message="Couldn't load metrics" />
    </div>
  ),
});

export const RendersDefaultCopyWithoutRetry = meta.story({
  name: "(Test) Renders default copy without retry",
  args: {},
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const status = canvas.getByRole("status");

    await expect(status).toBeVisible();
    await expect(within(status).getByText("Couldn't load data")).toBeVisible();
    await expect(canvas.queryByRole("button")).toBeNull();
  },
});

const onRetryClick = fn();

export const CallsOnRetryWhenClicked = meta.story({
  name: "(Test) Renders custom copy and triggers retry",
  args: {
    message: "Couldn't load scores",
    description: "Scores are temporarily unavailable. Try again in a moment.",
    onRetry: onRetryClick,
  },
  play: async ({ canvasElement }) => {
    onRetryClick.mockClear();
    const canvas = within(canvasElement);
    const status = canvas.getByRole("status");

    await expect(
      within(status).getByText("Couldn't load scores"),
    ).toBeVisible();
    await expect(
      within(status).getByText(
        "Scores are temporarily unavailable. Try again in a moment.",
      ),
    ).toBeVisible();

    const retryButton = canvas.getByRole("button", { name: "Retry" });
    await expect(retryButton).toBeEnabled();
    await userEvent.click(retryButton);

    await expect(onRetryClick).toHaveBeenCalledOnce();
  },
});

const onRetryingClick = fn();

export const DisablesRetryWhileRetrying = meta.story({
  name: "(Test) Disables retry button while retrying",
  args: {
    message: "Couldn't load scores",
    onRetry: onRetryingClick,
    isRetrying: true,
  },
  play: async ({ canvasElement }) => {
    onRetryingClick.mockClear();
    const canvas = within(canvasElement);
    const retryButton = canvas.getByRole("button", { name: "Retry" });

    await expect(retryButton).toBeDisabled();
    await expect(retryButton).toHaveAttribute("aria-busy", "true");
    await userEvent.click(retryButton);
    await expect(onRetryingClick).not.toHaveBeenCalled();
  },
});
