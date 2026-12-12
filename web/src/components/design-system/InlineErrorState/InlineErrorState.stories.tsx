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
    description: "Check your connection and try again.",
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
    description: "Check your connection and try again.",
    onRetry: fn(),
    isRetrying: true,
  },
});

export const Small = meta.story({
  args: {
    size: "sm",
    message: "Couldn't load scores",
    onRetry: fn(),
  },
});

export const SmallWithoutRetry = meta.story({
  args: {
    size: "sm",
    message: "Couldn't load metrics",
  },
});

export const SmallRetrying = meta.story({
  args: {
    size: "sm",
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
      <div className="w-80">
        <InlineErrorState
          message="Couldn't load evaluation scores for this time range because the query took too long to respond"
          description="Try narrowing the date filter or retrying in a moment."
          onRetry={() => undefined}
        />
      </div>
      <div className="w-56">
        <InlineErrorState
          size="sm"
          message="Couldn't load evaluation scores for this row because the query timed out"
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
    <div className="grid w-[560px] gap-6">
      <div className="flex flex-col gap-3">
        <p className="text-muted-foreground text-xs font-bold">
          Default (panels, cards, dashboard tiles)
        </p>
        <InlineErrorState onRetry={() => undefined} />
        <InlineErrorState
          message="Couldn't load scores"
          description="Check your connection and try again."
          onRetry={() => undefined}
        />
        <InlineErrorState
          message="Couldn't load scores"
          description="Check your connection and try again."
          onRetry={() => undefined}
          isRetrying
        />
        <InlineErrorState
          message="Couldn't load filter options"
          description="You can still type a filter value manually."
        />
      </div>
      <div className="flex flex-col gap-3">
        <p className="text-muted-foreground text-xs font-bold">
          Small (table cells, dropdowns)
        </p>
        <InlineErrorState
          size="sm"
          message="Couldn't load scores"
          onRetry={() => undefined}
        />
        <InlineErrorState
          size="sm"
          message="Couldn't load scores"
          onRetry={() => undefined}
          isRetrying
        />
        <InlineErrorState size="sm" message="Couldn't load metrics" />
      </div>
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
    description: "Check your connection and try again.",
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
      within(status).getByText("Check your connection and try again."),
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
