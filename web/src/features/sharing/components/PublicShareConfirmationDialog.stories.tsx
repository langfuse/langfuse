import { withOpenOverlay } from "@/.storybook/decorators/withOpenOverlay";
import { expect, fn, userEvent, within } from "storybook/test";

import preview from "../../../../.storybook/preview";
import { PublicShareConfirmationDialog } from "./PublicShareConfirmationDialog";

const meta = preview.meta({
  component: PublicShareConfirmationDialog,
  args: { kind: "trace" as const, onConfirm: fn(), onInvite: fn() },
  parameters: { layout: "fullscreen" },
  decorators: [withOpenOverlay],
});

export const Trace = meta.story({});

export const WithoutInviteAccess = meta.story({
  name: "(Test) Offers no invite to someone who can't invite",
  args: { kind: "session" as const, onInvite: undefined },
  play: async ({ args, canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body);

    await expect(
      body.getByRole("dialog", { name: "Make this session public?" }),
    ).toBeInTheDocument();
    await expect(
      body.queryByRole("button", { name: "Invite viewers instead" }),
    ).not.toBeInTheDocument();
    await userEvent.click(body.getByRole("button", { name: "Make public" }));
    await expect(args.onConfirm).toHaveBeenCalledOnce();
  },
});

export const InvitesInstead = meta.story({
  name: "(Test) Inviting teammates instead doesn't make it public",
  play: async ({ args, canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body);

    await userEvent.click(
      body.getByRole("button", { name: "Invite viewers instead" }),
    );
    await expect(args.onInvite).toHaveBeenCalledOnce();
    await expect(args.onConfirm).not.toHaveBeenCalled();
  },
});

export const CancelKeepsItPrivate = meta.story({
  name: "(Test) Cancel, Escape and the close button never make it public",
  // Stays open, so each way of dismissing it is tried in turn.
  parameters: { openOverlay: { onBeforeClose: () => false } },
  play: async ({ args, canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body);

    await userEvent.keyboard("{Escape}");
    await userEvent.click(body.getByRole("button", { name: "Close" }));
    await userEvent.click(body.getByRole("button", { name: "Cancel" }));
    await expect(args.onConfirm).not.toHaveBeenCalled();
    await expect(args.onInvite).not.toHaveBeenCalled();
  },
});
