import { expect, fn, spyOn, userEvent, waitFor, within } from "storybook/test";

import preview from "../../../../.storybook/preview";
import { Button } from "@/src/components/design-system/Button/Button";
import { DialogController } from "@/src/components/design-system/DialogController/DialogController";
import { Layer } from "@/src/components/design-system/Layer/Layer";
import { Toaster } from "@/src/components/ui/Toaster";
import { useCopyAdminRequest } from "@/src/features/in-app-agent/lib/useCopyAdminRequest";
import {
  EnableAiFeaturesDialogView,
  HALO_REQUIREMENT,
} from "./EnableAiFeaturesDialogView";

type EnableAiFeaturesDialogViewProps = Parameters<
  typeof EnableAiFeaturesDialogView
>[0];

const SAMPLE_REQUEST =
  "Hi! Could you enable AI features for our Langfuse organization? You can turn them on in the organization settings: https://cloud.langfuse.com/organization/demo/settings\n\nData stays within your Langfuse AWS region. It is never used to train AI models and not shared with third parties.\n\nThanks!";

function EnableAiFeaturesDialogDemo(props: EnableAiFeaturesDialogViewProps) {
  return (
    <DialogController<true>
      initialState={() => true}
      renderDialog={() => <EnableAiFeaturesDialogView {...props} />}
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
function AskAdminDialogDemo() {
  const { copyRequest, isRequestCopied } = useCopyAdminRequest();

  return (
    <>
      <EnableAiFeaturesDialogDemo
        requirement={HALO_REQUIREMENT}
        canEnable={false}
        isRequestCopied={isRequestCopied}
        onCopyRequest={() => {
          copyRequest(SAMPLE_REQUEST);
        }}
        isEmailRequestPending={false}
        isEmailRequested={false}
        onEmailAdmins={() => undefined}
      />
      <Layer name="toast">
        <Toaster visibleToasts={1} />
      </Layer>
    </>
  );
}

const meta = preview.meta({
  component: EnableAiFeaturesDialogDemo,
  parameters: {
    layout: "fullscreen",
  },
});

export const CanEnable = meta.story({
  args: {
    requirement: HALO_REQUIREMENT,
    canEnable: true,
    isEnabling: false,
    onEnable: fn(),
  },
});

export const Enabling = meta.story({
  args: {
    requirement: HALO_REQUIREMENT,
    canEnable: true,
    isEnabling: true,
    onEnable: fn(),
  },
});

export const AskAdmin = meta.story({
  name: "Ask an admin",
  args: {
    requirement: HALO_REQUIREMENT,
    canEnable: false,
    isRequestCopied: false,
    onCopyRequest: fn(),
    isEmailRequestPending: false,
    isEmailRequested: false,
    onEmailAdmins: fn(),
  },
  render: () => <AskAdminDialogDemo />,
});

export const RequestCopied = meta.story({
  args: {
    requirement: HALO_REQUIREMENT,
    canEnable: false,
    isRequestCopied: true,
    onCopyRequest: fn(),
    isEmailRequestPending: false,
    isEmailRequested: false,
    onEmailAdmins: fn(),
  },
});

export const AdminsNotified = meta.story({
  args: {
    requirement: HALO_REQUIREMENT,
    canEnable: false,
    isRequestCopied: false,
    onCopyRequest: fn(),
    isEmailRequestPending: false,
    isEmailRequested: true,
    onEmailAdmins: fn(),
  },
});

export const TestCopyRequestConfirms = meta.story({
  name: "(Test) Copy request confirms on the button and in a toast",
  args: AskAdmin.input.args,
  render: () => <AskAdminDialogDemo />,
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
