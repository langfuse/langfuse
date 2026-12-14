import {
  expect,
  fireEvent,
  fn,
  userEvent,
  waitFor,
  within,
} from "storybook/test";
import { useRef, useState } from "react";
import { flushSync } from "react-dom";
import * as DialogPrimitive from "@radix-ui/react-dialog";

import preview from "../../../../.storybook/preview";
import { Button } from "../Button/Button";
import { Dialog } from "@/src/components/design-system/Dialog/Dialog";

import { DialogController } from "./DialogController";

const meta = preview.meta({
  component: DialogController,
  parameters: {
    layout: "fullscreen",
  },
});

function StatefulContent({
  closeDialog,
  initialValue,
  startPendingSave,
  finishPendingSave,
}: {
  closeDialog: () => void;
  initialValue: string;
  startPendingSave: (close: () => void) => void;
  finishPendingSave: () => void;
}) {
  const [value, setValue] = useState(initialValue);

  return (
    <Dialog title="Stateful content">
      <Dialog.Body>
        <input
          aria-label="Draft"
          value={value}
          onChange={(event) => setValue(event.target.value)}
        />
        <button type="button" onClick={closeDialog}>
          Close from content
        </button>
        <button type="button" onClick={() => startPendingSave(closeDialog)}>
          Start pending save
        </button>
        <button type="button" onClick={finishPendingSave}>
          Finish pending save
        </button>
      </Dialog.Body>
    </Dialog>
  );
}

export const FreshContentOnOpen = meta.story({
  name: "(Test) Fresh content on open",
  render: function Render() {
    const [finishPendingSave, setFinishPendingSave] = useState(() => () => {});
    return (
      <DialogController<string>
        renderDialog={({ state, closeDialog }) => (
          <StatefulContent
            closeDialog={closeDialog}
            initialValue={state}
            startPendingSave={(close) => setFinishPendingSave(() => close)}
            finishPendingSave={finishPendingSave}
          />
        )}
      >
        {({ openDialog }) => (
          <>
            <button type="button" onClick={() => openDialog("")}>
              Open
            </button>
            <button type="button" onClick={() => openDialog("updated")}>
              Open updated
            </button>
          </>
        )}
      </DialogController>
    );
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);

    await userEvent.click(canvas.getByRole("button", { name: "Open" }));
    await userEvent.type(body.getByRole("textbox", { name: "Draft" }), "old");
    await userEvent.click(
      body.getByRole("button", { name: "Start pending save" }),
    );
    await userEvent.click(
      body.getByRole("button", { name: "Close from content" }),
    );
    await waitFor(() =>
      expect(canvas.getByRole("button", { name: "Open" })).toBeVisible(),
    );
    await userEvent.click(canvas.getByRole("button", { name: "Open" }));

    expect(body.getByRole("textbox", { name: "Draft" })).toHaveValue("");

    await userEvent.click(
      body.getByRole("button", { name: "Close from content" }),
    );
    await waitFor(() =>
      expect(
        canvas.getByRole("button", { name: "Open updated" }),
      ).toBeVisible(),
    );
    await userEvent.click(canvas.getByRole("button", { name: "Open updated" }));
    expect(body.getByRole("textbox", { name: "Draft" })).toHaveValue("updated");
    await userEvent.click(
      body.getByRole("button", { name: "Finish pending save" }),
    );
    await expect(body.getByRole("dialog")).toHaveAttribute(
      "data-state",
      "open",
    );
    await waitFor(() =>
      expect(body.getByRole("textbox", { name: "Draft" })).toBeVisible(),
    );
    expect(body.getByRole("textbox", { name: "Draft" })).toHaveValue("updated");
    await userEvent.click(
      body.getByRole("button", { name: "Close from content" }),
    );
    await waitFor(() =>
      expect(canvas.getByRole("button", { name: "Open" })).toBeVisible(),
    );
  },
});

export const StateValues = meta.story({
  name: "(Test) State values",
  render: () => (
    <DialogController<string | null | undefined>
      renderDialog={({ state, closeDialog }) => (
        <Dialog title="Stateful dialog">
          <Dialog.Body>
            <output data-testid="dialog-state">{String(state)}</output>
            <button type="button" onClick={closeDialog}>
              Close from content
            </button>
          </Dialog.Body>
        </Dialog>
      )}
    >
      {({ isOpen, openDialog }) => (
        <>
          <output data-testid="open-state">{isOpen ? "open" : "closed"}</output>
          <button type="button" onClick={() => openDialog(null)}>
            Open with null
          </button>
          <button type="button" onClick={() => openDialog(undefined)}>
            Open with undefined
          </button>
        </>
      )}
    </DialogController>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);

    await userEvent.click(
      canvas.getByRole("button", { name: "Open with null" }),
    );
    await waitFor(() => {
      expect(body.getByTestId("dialog-state")).toHaveTextContent("null");
      expect(canvas.getByTestId("open-state")).toHaveTextContent("open");
    });

    await userEvent.click(
      body.getByRole("button", { name: "Close from content" }),
    );
    await waitFor(() => {
      expect(canvas.getByTestId("open-state")).toHaveTextContent("closed");
      expect(body.queryByText("Stateful dialog")).not.toBeInTheDocument();
    });
    await waitFor(() =>
      expect(
        canvas.getByRole("button", { name: "Open with undefined" }),
      ).toBeVisible(),
    );

    await userEvent.click(
      canvas.getByRole("button", { name: "Open with undefined" }),
    );
    await waitFor(() =>
      expect(body.getByTestId("dialog-state")).toHaveTextContent("undefined"),
    );
    await userEvent.click(
      body.getByRole("button", { name: "Close from content" }),
    );
    await waitFor(() =>
      expect(
        canvas.getByRole("button", { name: "Open with null" }),
      ).toBeVisible(),
    );
  },
});

const onBeforeClose = fn(() => false);
const onDismiss = fn();

export const CloseVeto = meta.story({
  name: "(Test) Close veto",
  render: () => (
    <DialogController
      onBeforeClose={onBeforeClose}
      onDismiss={onDismiss}
      renderDialog={() => <Dialog title="Vetoed dialog" text="Content" />}
    >
      {({ openDialog }) => (
        <button type="button" onClick={() => openDialog()}>
          Open
        </button>
      )}
    </DialogController>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);

    onBeforeClose.mockClear();
    onDismiss.mockClear();
    await userEvent.click(canvas.getByRole("button", { name: "Open" }));
    await waitFor(() => expect(body.getByText("Vetoed dialog")).toBeVisible());
    await userEvent.keyboard("{Escape}");

    await waitFor(() => {
      expect(onBeforeClose).toHaveBeenCalledOnce();
      expect(onDismiss).not.toHaveBeenCalled();
      expect(body.getByText("Vetoed dialog")).toBeVisible();
    });
    onBeforeClose.mockImplementationOnce(() => true);
    await userEvent.keyboard("{Escape}");
    await waitFor(() =>
      expect(body.queryByText("Vetoed dialog")).not.toBeInTheDocument(),
    );
    await waitFor(() =>
      expect(canvas.getByRole("button", { name: "Open" })).toBeVisible(),
    );
  },
});

export const InitialState = meta.story({
  name: "(Test) Initial state",
  render: () => (
    <DialogController<string>
      initialState={() => "Initial state"}
      renderDialog={({ state }) => <Dialog title={state} text="Content" />}
    >
      {({ openDialog }) => (
        <button type="button" onClick={() => openDialog("Initial state")}>
          Open
        </button>
      )}
    </DialogController>
  ),
  play: async ({ canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body);

    await waitFor(() => expect(body.getByText("Initial state")).toBeVisible());
    await userEvent.keyboard("{Escape}");
    await waitFor(() =>
      expect(body.queryByText("Initial state")).not.toBeInTheDocument(),
    );
  },
});

export const ReleasesContentAfterExit = meta.story({
  name: "(Test) Releases content and restores focus after exit",
  render: () => (
    <DialogController
      renderDialog={() => (
        <>
          <span>Dialog payload</span>
          <Dialog title="Example" text="Dialog body" closeLabel="Done" />
        </>
      )}
    >
      {({ openDialog }) => (
        <button type="button" onClick={openDialog}>
          Open
        </button>
      )}
    </DialogController>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    const trigger = canvas.getByRole("button", { name: "Open" });

    await userEvent.click(trigger);
    await expect(canvas.getByText("Dialog payload")).toBeInTheDocument();
    await userEvent.click(await body.findByRole("button", { name: "Done" }));
    await waitFor(() =>
      expect(canvas.queryByText("Dialog payload")).not.toBeInTheDocument(),
    );
    await expect(trigger).toHaveFocus();
    await userEvent.click(trigger);
    await waitFor(() =>
      expect(body.getByRole("dialog", { name: "Example" })).toBeVisible(),
    );

    // Keep Radix's exit animation running past the controller's fallback.
    const dialog = body.getByRole("dialog", { name: "Example" });
    dialog.style.animationDuration = "2s";
    await userEvent.keyboard("{Escape}");
    await expect(dialog).toHaveAttribute("data-state", "closed");
    await waitFor(() => {
      expect(dialog).not.toBeInTheDocument();
      expect(trigger).toHaveFocus();
    });
  },
});

export const IndependentDialogExit = meta.story({
  name: "(Test) Releases content when an independent dialog closes",
  render: () => (
    <DialogController
      renderDialog={({ closeDialog, isOpen }) => (
        <>
          <span>Independent dialog payload</span>
          <DialogPrimitive.Root open={isOpen}>
            <DialogPrimitive.Portal>
              <DialogPrimitive.Content aria-describedby={undefined}>
                <DialogPrimitive.Title>
                  Independent dialog
                </DialogPrimitive.Title>
                <button type="button" onClick={closeDialog}>
                  Close independent dialog
                </button>
              </DialogPrimitive.Content>
            </DialogPrimitive.Portal>
          </DialogPrimitive.Root>
        </>
      )}
    >
      {({ openDialog }) => (
        <button type="button" onClick={openDialog}>
          Open
        </button>
      )}
    </DialogController>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    await userEvent.click(canvas.getByRole("button", { name: "Open" }));
    await expect(
      canvas.getByText("Independent dialog payload"),
    ).toBeInTheDocument();
    await userEvent.click(
      await body.findByRole("button", { name: "Close independent dialog" }),
    );
    await waitFor(() =>
      expect(
        canvas.queryByText("Independent dialog payload"),
      ).not.toBeInTheDocument(),
    );
  },
});

export const IgnoresStaleFocusCallbacks = meta.story({
  name: "(Test) Remounting or replacing content keeps focus in the open dialog",
  render: function Render() {
    const [contentKey, setContentKey] = useState(0);
    return (
      <DialogController<string>
        renderDialog={({ state, closeDialog }) => (
          <Dialog key={contentKey} title={state}>
            <Dialog.Body>
              <button
                type="button"
                onClick={() => setContentKey((key) => key + 1)}
              >
                Remount content
              </button>
              <button
                type="button"
                onClick={() => {
                  flushSync(() => setContentKey((key) => key + 1));
                  closeDialog();
                }}
              >
                Remount and close
              </button>
            </Dialog.Body>
          </Dialog>
        )}
      >
        {({ openDialog, openDialogFrom }) => (
          <>
            <button type="button" onClick={() => openDialog("First dialog")}>
              Open first
            </button>
            <button
              type="button"
              onClick={(event) =>
                openDialogFrom(event.currentTarget, "Second dialog")
              }
            >
              Open second
            </button>
          </>
        )}
      </DialogController>
    );
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    const replacement = canvas.getByRole("button", { name: "Open second" });
    await userEvent.click(canvas.getByRole("button", { name: "Open first" }));
    const original = await body.findByRole("button", {
      name: "Remount content",
    });
    await userEvent.click(original);
    await expect(original).not.toBeInTheDocument();
    await expect(
      body.getByRole("button", { name: "Remount content" }),
    ).toHaveFocus();

    await userEvent.keyboard("{Escape}");
    // Replace the closing instance before its exit animation completes.
    await fireEvent.click(replacement);
    const dialog = await body.findByRole("dialog", { name: "Second dialog" });
    await expect(
      within(dialog).getByRole("button", { name: "Remount content" }),
    ).toHaveFocus();
    await userEvent.click(
      within(dialog).getByRole("button", { name: "Remount and close" }),
    );
    const exitingDialog = body.getByRole("dialog", { hidden: true });
    await expect(exitingDialog).toHaveAttribute("data-state", "closed");
    await expect(replacement).not.toHaveFocus();
    await waitFor(() => {
      expect(exitingDialog).not.toBeInTheDocument();
      expect(replacement).toHaveFocus();
    });
  },
});

export const StackedDialogFocus = meta.story({
  name: "(Test) Focus enters a stacked dialog and returns to its trigger",
  render: function Render() {
    const emailInputRef = useRef<HTMLInputElement | null>(null);
    return (
      <DialogController
        renderDialog={() => (
          <Dialog
            title="Invite teammates"
            initialFocusRef={emailInputRef}
            closeLabel="Cancel"
            actions={[{ label: "Invite" }]}
          >
            <Dialog.Body>
              <button type="button">Role</button>
              <input aria-label="Email address" ref={emailInputRef} />
            </Dialog.Body>
          </Dialog>
        )}
      >
        {({ openDialogFrom }) => (
          <DialogController
            renderDialog={() => (
              <Dialog title="New queue">
                <Dialog.Body>
                  <Button
                    type="button"
                    text="Open invite dialog"
                    aria-haspopup="dialog"
                    onClick={(event) => openDialogFrom(event.currentTarget)}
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
      </DialogController>
    );
  },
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
