import { Lock } from "@langfuse/icons";
import { useState } from "react";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";

import preview from "../../../../../.storybook/preview";
import { InlineButton } from "@/src/components/design-system/InlineButton/InlineButton";
import { LockMessage } from "@/src/features/plan-locks/components/LockMessage/LockMessage";
import { LockPopover, READ_DELAY_MS } from "./LockPopover";

const message = (
  <LockMessage
    id="annotation-queues"
    plan="cloud:hobby"
    organizationId="org-1"
    state={{
      kind: "plan",
      liftingPlan: "cloud:core",
      via: "upgrade",
      limit: { used: 1, max: 1 },
    }}
  />
);

const meta = preview.meta({
  component: LockPopover,
  args: {
    message,
    children: <InlineButton icon={Lock} text="New queue" disabled />,
    onAfterRead: fn(),
  },
});

export const OpensOnClick = meta.story({
  name: "(Test) Opens on a click or tap",
  play: async ({ canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body);
    const trigger = within(canvasElement)
      .getByText("New queue")
      .closest("[tabindex]");
    if (!trigger) throw new Error("The popover's trigger is missing");
    await userEvent.click(trigger);
    await waitFor(() =>
      expect(body.getByRole("link", { name: "Upgrade to Core" })).toBeVisible(),
    );
  },
});

export const OpensOnFocus = meta.story({
  name: "(Test) Opens on keyboard focus",
  play: async ({ canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body);
    await userEvent.tab();
    await waitFor(() =>
      expect(body.getByRole("link", { name: "Upgrade to Core" })).toBeVisible(),
    );
  },
});

export const ReportsARead = meta.story({
  name: "(Test) Reports a read once, after the message stays open",
  play: async ({ args, canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body);
    const trigger = within(canvasElement)
      .getByText("New queue")
      .closest("[tabindex]");
    if (!trigger) throw new Error("The popover's trigger is missing");
    await userEvent.click(trigger);
    await waitFor(() =>
      expect(body.getByRole("link", { name: "Upgrade to Core" })).toBeVisible(),
    );
    await expect(args.onAfterRead).not.toHaveBeenCalled();
    await waitFor(() => expect(args.onAfterRead).toHaveBeenCalledTimes(1), {
      timeout: READ_DELAY_MS * 3,
    });
    await userEvent.keyboard("{Escape}");
    await waitFor(() =>
      expect(body.queryByRole("link", { name: "Upgrade to Core" })).toBeNull(),
    );
    await userEvent.click(trigger);
    await waitFor(() =>
      expect(body.getByRole("link", { name: "Upgrade to Core" })).toBeVisible(),
    );
    await new Promise((resolve) => setTimeout(resolve, READ_DELAY_MS * 1.5));
    await expect(args.onAfterRead).toHaveBeenCalledTimes(1);
  },
});

/** The lock's next reporter, as when its state changes while the popover stays on the page. */
const nextReporter = fn();

function ReporterSwap({ first }: { first: () => void }) {
  const [isSwapped, setIsSwapped] = useState(false);
  return (
    <div className="flex items-center gap-4">
      <LockPopover
        message={message}
        onAfterRead={isSwapped ? nextReporter : first}
      >
        <InlineButton icon={Lock} text="New queue" disabled />
      </LockPopover>
      <button type="button" onClick={() => setIsSwapped(true)}>
        Change the lock
      </button>
    </div>
  );
}

export const CountsANewReporter = meta.story({
  name: "(Test) Counts a read again once the lock's reporter changes",
  render: (args) => <ReporterSwap first={args.onAfterRead} />,
  play: async ({ args, canvasElement }) => {
    nextReporter.mockClear();
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    const trigger = canvas.getByText("New queue").closest("[tabindex]");
    if (!trigger) throw new Error("The popover's trigger is missing");
    const readOnce = async (reporter: () => void) => {
      await userEvent.click(trigger);
      await waitFor(() =>
        expect(
          body.getByRole("link", { name: "Upgrade to Core" }),
        ).toBeVisible(),
      );
      await waitFor(() => expect(reporter).toHaveBeenCalledTimes(1), {
        timeout: READ_DELAY_MS * 3,
      });
      await userEvent.keyboard("{Escape}");
      await waitFor(() =>
        expect(
          body.queryByRole("link", { name: "Upgrade to Core" }),
        ).toBeNull(),
      );
    };
    await readOnce(args.onAfterRead);
    await userEvent.click(
      canvas.getByRole("button", { name: "Change the lock" }),
    );
    await readOnce(nextReporter);
    await expect(args.onAfterRead).toHaveBeenCalledTimes(1);
  },
});

export const IgnoresABriefHover = meta.story({
  name: "(Test) Doesn't count a hover that leaves before the message is read",
  play: async ({ args, canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body);
    const trigger = within(canvasElement)
      .getByText("New queue")
      .closest("[tabindex]");
    if (!trigger) throw new Error("The popover's trigger is missing");
    await userEvent.hover(trigger);
    await waitFor(() =>
      expect(body.getByRole("link", { name: "Upgrade to Core" })).toBeVisible(),
    );
    // Half a read: with the card's close delay on top, it stays up just past the read delay.
    await new Promise((resolve) => setTimeout(resolve, READ_DELAY_MS / 2));
    await userEvent.unhover(trigger);
    await waitFor(() =>
      expect(body.queryByRole("link", { name: "Upgrade to Core" })).toBeNull(),
    );
    await new Promise((resolve) => setTimeout(resolve, READ_DELAY_MS * 2));
    await expect(args.onAfterRead).not.toHaveBeenCalled();
  },
});
