import { expect, fn, spyOn, userEvent, waitFor, within } from "storybook/test";

import preview from "../../../../.storybook/preview";
import { Button } from "@/src/components/design-system/Button/Button";
import { DialogController } from "@/src/components/design-system/DialogController/DialogController";
import { Layer } from "@/src/components/design-system/Layer/Layer";
import { Toaster } from "@/src/components/ui/Toaster";
import { useCopyAdminRequest } from "@/src/features/in-app-agent/lib/useCopyAdminRequest";
import { InAppAgentDisabledDialogView } from "./InAppAgentDisabledDialogView";

type InAppAgentDisabledDialogViewProps = Parameters<
  typeof InAppAgentDisabledDialogView
>[0];

const SAMPLE_REQUEST =
  "Hi! Could you enable AI features for our Langfuse organization? You can turn them on in the organization settings: https://cloud.langfuse.com/organization/demo/settings\n\nThanks!";

function InAppAgentDisabledDialogDemo(
  props: InAppAgentDisabledDialogViewProps,
) {
  return (
    <DialogController<true>
      initialState={() => true}
      renderDialog={() => <InAppAgentDisabledDialogView {...props} />}
    >
      {({ openDialog }) => (
        <Button
          onClick={() => {
            openDialog(true);
          }}
          text="Open dialog"
        />
      )}
    </DialogController>
  );
}

// Copy request behaves as in the app: clipboard, "Copied" label, toast.
function AskAdminDialogDemo({ canEmailAdmins }: { canEmailAdmins: boolean }) {
  const { copyRequest, isRequestCopied } = useCopyAdminRequest();

  return (
    <>
      <InAppAgentDisabledDialogDemo
        canEnable={false}
        canEmailAdmins={canEmailAdmins}
        isRequestCopied={isRequestCopied}
        onCopyRequest={() => {
          copyRequest(SAMPLE_REQUEST);
        }}
        onEmailAdmins={() => undefined}
      />
      <Layer name="toast">
        <Toaster visibleToasts={1} />
      </Layer>
    </>
  );
}

const meta = preview.meta({
  component: InAppAgentDisabledDialogDemo,
  parameters: {
    layout: "fullscreen",
  },
});

export const CanEnable = meta.story({
  args: {
    canEnable: true,
    isEnabling: false,
    onEnable: fn(),
  },
});

export const Enabling = meta.story({
  args: {
    canEnable: true,
    isEnabling: true,
    onEnable: fn(),
  },
});

export const AskAdmin = meta.story({
  name: "Ask an admin",
  args: {
    canEnable: false,
    canEmailAdmins: true,
    isRequestCopied: false,
    onCopyRequest: fn(),
    onEmailAdmins: fn(),
  },
  render: () => <AskAdminDialogDemo canEmailAdmins />,
});

export const RequestCopied = meta.story({
  args: {
    canEnable: false,
    canEmailAdmins: true,
    isRequestCopied: true,
    onCopyRequest: fn(),
    onEmailAdmins: fn(),
  },
});

export const AdminsUnknown = meta.story({
  args: {
    canEnable: false,
    canEmailAdmins: false,
    isRequestCopied: false,
    onCopyRequest: fn(),
    onEmailAdmins: fn(),
  },
  render: () => <AskAdminDialogDemo canEmailAdmins={false} />,
});

export const TestCopyRequestConfirms = meta.story({
  name: "(Test) Copy request confirms on the button and in a toast",
  args: AskAdmin.input.args,
  render: () => <AskAdminDialogDemo canEmailAdmins />,
  play: async ({ canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body);
    const copy = spyOn(navigator.clipboard, "writeText").mockResolvedValue();

    try {
      await userEvent.click(
        await body.findByRole("button", { name: "Copy request" }),
      );

      await expect(copy).toHaveBeenCalledWith(SAMPLE_REQUEST);
      await waitFor(async () => {
        await expect(body.getByText("Request copied")).toBeVisible();
      });
      // The button keeps focus through its label change.
      await expect(body.getByRole("button", { name: "Copied" })).toHaveFocus();
    } finally {
      copy.mockRestore();
    }
  },
});
