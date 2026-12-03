import { expect, userEvent, waitFor, within } from "storybook/test";

import preview from "../../../../.storybook/preview";
import { Button } from "../Button/Button";
import { Dialog } from "../Dialog/Dialog";
import { DialogController } from "../DialogController/DialogController";
import { TriggerAwareDialogController } from "./TriggerAwareDialogController";

const meta = preview.meta({
  component: TriggerAwareDialogController,
  parameters: { layout: "fullscreen" },
});

export default meta;

export const StackedDialogFocus = meta.story({
  name: "(Test) Focus enters a stacked dialog and returns to its trigger",
  render: () => (
    <TriggerAwareDialogController
      renderDialog={({ binding }) => (
        <Dialog
          title="Invite teammates"
          closeLabel="Cancel"
          actions={[{ label: "Invite" }]}
          onCloseAutoFocus={binding.onCloseAutoFocus}
        >
          <Dialog.Body>
            <input aria-label="Email address" autoFocus />
          </Dialog.Body>
        </Dialog>
      )}
    >
      {({ getTriggerProps }) => (
        <DialogController
          renderDialog={() => (
            <Dialog title="New queue">
              <Dialog.Body>
                <Button
                  type="button"
                  text="Open invite dialog"
                  {...getTriggerProps<HTMLButtonElement>()}
                />
              </Dialog.Body>
            </Dialog>
          )}
        >
          {({ openDialog }) => (
            <button type="button" onClick={() => openDialog()}>
              Open queue dialog
            </button>
          )}
        </DialogController>
      )}
    </TriggerAwareDialogController>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    await userEvent.click(
      canvas.getByRole("button", { name: "Open queue dialog" }),
    );
    const trigger = await body.findByRole("button", {
      name: "Open invite dialog",
    });
    await userEvent.click(trigger);

    const inviteDialog = await body.findByRole("dialog", {
      name: "Invite teammates",
    });
    await waitFor(() =>
      expect(within(inviteDialog).getByRole("textbox")).toHaveFocus(),
    );
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(trigger).toHaveFocus());
  },
});
