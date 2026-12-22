import { expect, fn, userEvent, within } from "storybook/test";

import preview from "../../../../.storybook/preview";
import { ErrorBanner } from "./ErrorBanner";

const meta = preview.meta({
  component: ErrorBanner,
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
    message: "Couldn't load filter options",
    description: "You can still type a filter value manually.",
  },
});

export const Retrying = meta.story({
  args: {
    message: "Couldn't load scores",
    description: "Scores are temporarily unavailable. Try again in a moment.",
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
      <div className="w-80">
        <ErrorBanner
          message="Couldn't load evaluation scores for this time range because the query timed out"
          description="Try narrowing the date range or retrying in a moment."
          onRetry={() => undefined}
        />
      </div>
      <div className="w-80">
        <ErrorBanner
          message="Couldn't load evaluation scores for this time range because the query timed out"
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
    <div className="grid w-[560px] gap-3">
      <ErrorBanner onRetry={() => undefined} />
      <ErrorBanner
        message="Couldn't load scores"
        description="Scores are temporarily unavailable. Try again in a moment."
        onRetry={() => undefined}
      />
      <ErrorBanner
        message="Couldn't load scores"
        description="Scores are temporarily unavailable. Try again in a moment."
        onRetry={() => undefined}
        isRetrying
      />
      <ErrorBanner
        message="Couldn't load filter options"
        description="You can still type a filter value manually."
      />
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

export const RendersMessageWhenDescriptionIsEmpty = meta.story({
  name: "(Test) Renders message when description is empty",
  args: {
    description: "",
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const status = canvas.getByRole("status");

    await expect(within(status).getByText("Couldn't load data")).toBeVisible();
  },
});
