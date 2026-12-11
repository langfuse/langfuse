import { Lock } from "@langfuse/icons";
import { expect, userEvent, waitFor, within } from "storybook/test";

import preview from "../../../../../.storybook/preview";
import { InlineButton } from "@/src/components/design-system/InlineButton/InlineButton";
import { LockMessage } from "@/src/features/plan-locks/components/LockMessage/LockMessage";
import { LockPopover } from "./LockPopover";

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
