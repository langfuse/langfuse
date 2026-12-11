import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DialogController } from "@/src/components/design-system/DialogController/DialogController";
import { LayerProvider } from "@/src/context/LayerContext/LayerContext";
import { SessionManageViewsDialog } from "./SessionManageViewsDialog";

beforeEach(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe = vi.fn();
      unobserve = vi.fn();
      disconnect = vi.fn();
    },
  );
});
afterEach(() => vi.unstubAllGlobals());

it("lets users discover and apply a legacy preset", () => {
  const onApply = vi.fn();
  render(
    <LayerProvider>
      <DialogController
        renderDialog={() => (
          <SessionManageViewsDialog
            views={[]}
            pinnedViewIds={["messages"]}
            canEdit={false}
            isLoading={false}
            error={undefined}
            onPin={vi.fn()}
            onUnpin={vi.fn()}
            onEditView={vi.fn()}
            onReorder={vi.fn()}
            onDeleteView={vi.fn()}
            legacy={{
              views: [{ id: "old", name: "Old session view" }],
              isLoading: false,
              error: undefined,
              onApply,
            }}
          />
        )}
      >
        {({ openDialog }) => <button onClick={openDialog}>Open</button>}
      </DialogController>
    </LayerProvider>,
  );
  fireEvent.click(screen.getByRole("button", { name: "Open" }));
  fireEvent.mouseDown(screen.getByRole("tab", { name: "Legacy views" }), {
    button: 0,
    ctrlKey: false,
  });
  expect(
    screen.getByText(/columns and sorting are not transferred/i),
  ).toBeInTheDocument();
  fireEvent.click(
    screen.getByRole("button", { name: "Apply Old session view" }),
  );
  expect(onApply).toHaveBeenCalledWith("old");
});
