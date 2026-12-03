import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  act,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import { Dialog } from "@/src/components/design-system/Dialog/Dialog";
import {
  Dialog as LegacyDialog,
  DialogContent,
} from "@/src/components/ui/dialog";
import { LayerProvider } from "@/src/context/LayerContext/LayerContext";

import { DialogController } from "./DialogController";

afterEach(cleanup);

it("unmounts the entire rendered dialog after close and can open it again", async () => {
  render(
    <LayerProvider>
      <DialogController
        renderDialog={() => (
          <>
            <span>Dialog wrapper</span>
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
    </LayerProvider>,
  );

  fireEvent.click(screen.getByRole("button", { name: "Open" }));
  expect(screen.getByText("Dialog wrapper")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Done" }));
  await waitFor(() => expect(screen.queryByText("Dialog wrapper")).toBeNull());

  fireEvent.click(screen.getByRole("button", { name: "Open" }));
  expect(screen.getByRole("dialog", { name: "Example" })).toBeTruthy();
});

it("keeps focus in the new dialog when the previous dialog finishes closing", async () => {
  render(
    <LayerProvider>
      <DialogController<number>
        renderDialog={({ state }) => (
          <Dialog
            title={`Dialog ${state}`}
            text="Dialog body"
            closeLabel="Done"
            onCloseAutoFocus={(event) => {
              event.preventDefault();
              screen.getByRole("button", { name: "Open first" }).focus();
            }}
          />
        )}
      >
        {({ openDialog }) => (
          <>
            <button type="button" onClick={() => openDialog(1)}>
              Open first
            </button>
            <button type="button" onClick={() => openDialog(2)}>
              Open second
            </button>
          </>
        )}
      </DialogController>
    </LayerProvider>,
  );

  const secondTrigger = screen.getByRole("button", { name: "Open second" });
  fireEvent.click(screen.getByRole("button", { name: "Open first" }));
  fireEvent.click(screen.getByRole("button", { name: "Done" }));
  fireEvent.click(secondTrigger);

  const replacement = screen.getByRole("dialog", { name: "Dialog 2" });
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  expect(replacement.contains(document.activeElement)).toBe(true);
});

it("does not restore focus when content remounts while the controller stays open", async () => {
  const onCloseAutoFocus = vi.fn();
  const renderController = (contentKey: string) => (
    <DialogController
      initialState={() => true}
      renderDialog={() => (
        <Dialog
          key={contentKey}
          title="Example"
          closeLabel="Done"
          onCloseAutoFocus={onCloseAutoFocus}
        />
      )}
    >
      {() => null}
    </DialogController>
  );
  const { rerender } = render(renderController("first"));
  rerender(renderController("second"));
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  expect(onCloseAutoFocus).not.toHaveBeenCalled();
  expect(screen.getByRole("dialog", { name: "Example" })).toBeTruthy();
});

it("clears the controller payload after an independent dialog closes", async () => {
  const onCloseAutoFocus = vi.fn();
  render(
    <LayerProvider>
      <DialogController
        renderDialog={({ closeDialog, isOpen }) => (
          <>
            <span>Controller payload</span>
            <LegacyDialog open={isOpen}>
              <DialogContent onCloseAutoFocus={onCloseAutoFocus}>
                <button type="button" onClick={closeDialog}>
                  Close independent dialog
                </button>
              </DialogContent>
            </LegacyDialog>
          </>
        )}
      >
        {({ openDialog }) => (
          <button type="button" onClick={openDialog}>
            Open
          </button>
        )}
      </DialogController>
    </LayerProvider>,
  );

  fireEvent.click(screen.getByRole("button", { name: "Open" }));
  fireEvent.click(
    screen.getByRole("button", { name: "Close independent dialog" }),
  );
  await waitFor(() => expect(onCloseAutoFocus).toHaveBeenCalledTimes(1));
  await waitFor(() =>
    expect(screen.queryByText("Controller payload")).toBeNull(),
  );
});
