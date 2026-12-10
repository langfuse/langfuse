import { render, screen, within } from "@testing-library/react";
import { type ComponentProps } from "react";
import { describe, expect, it, vi } from "vitest";

import { DialogController } from "@/src/components/design-system/DialogController/DialogController";
import { LayerProvider } from "@/src/context/LayerContext/LayerContext";
import { InAppAgentDisabledDialogView } from "./InAppAgentDisabledDialogView";

vi.mock("@/src/features/organizations/hooks", () => ({
  useLangfuseCloudRegion: () => ({ isLangfuseCloud: true, region: "US" }),
}));

type ViewProps = ComponentProps<typeof InAppAgentDisabledDialogView>;

const askAdmin = {
  canEnable: false,
  isRequestCopied: false,
  onCopyRequest: () => undefined,
  onEmailAdmins: () => undefined,
} as const;

// The first "Close" is the header's close button.
const viewers: Array<{ props: ViewProps; buttons: string[] }> = [
  {
    props: { canEnable: true, isEnabling: false, onEnable: () => undefined },
    buttons: ["Close", "Cancel", "Enable AI features"],
  },
  {
    props: { ...askAdmin, canEmailAdmins: true },
    buttons: ["Close", "Copy request", "Email admins"],
  },
  {
    props: { ...askAdmin, canEmailAdmins: false },
    buttons: ["Close", "Close", "Copy request"],
  },
];

describe("InAppAgentDisabledDialogView", () => {
  it("offers each viewer the actions they can take", () => {
    for (const { props, buttons } of viewers) {
      const { unmount } = render(
        <LayerProvider>
          <DialogController<true>
            initialState={() => true}
            renderDialog={() => <InAppAgentDisabledDialogView {...props} />}
          >
            {() => null}
          </DialogController>
        </LayerProvider>,
      );

      const dialog = screen.getByRole("dialog", { name: "Enable AI features" });
      expect(
        within(dialog)
          .getAllByRole("button")
          .map((button) => button.textContent),
      ).toEqual(buttons);

      unmount();
    }
  });
});
