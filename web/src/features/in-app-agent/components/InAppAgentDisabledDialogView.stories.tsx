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
function AskAdminDialogDemo() {
  const { copyRequest, isRequestCopied } = useCopyAdminRequest();

  return (
    <>
      <InAppAgentDisabledDialogDemo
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
  component: InAppAgentDisabledDialogDemo,
  parameters: {
    layout: "fullscreen",
  },
});

export const CanEnable = meta.story({
  args: {
    mode: "ai_features_disabled",
    canEnable: true,
    isEnabling: false,
    onEnable: fn(),
    onConfigureModel: fn(),
  },
});

export const Enabling = meta.story({
  args: {
    mode: "ai_features_disabled",
    canEnable: true,
    isEnabling: true,
    onEnable: fn(),
    onConfigureModel: fn(),
  },
});

export const BlockedProjectBindingAdmin = meta.story({
  args: {
    mode: "blocked",
    blockedScope: "project",
    blockMessage:
      'The LLM connection "prod-openai" configured for this project was deleted. Select a new LLM connection or remove the project override.',
    canManageBinding: true,
    onConfigureModel: fn(),
  },
});

export const BlockedOrgBindingNonAdmin = meta.story({
  args: {
    mode: "blocked",
    blockedScope: "organization",
    blockMessage:
      'The organization default LLM connection "corp-bedrock" for Halo was deleted.',
    canManageBinding: false,
    isRequestCopied: false,
    onCopyRequest: fn(),
    isEmailRequestPending: false,
    isEmailRequested: false,
    onEmailAdmins: fn(),
  },
});

export const InstanceUnconfiguredAdmin = meta.story({
  args: {
    mode: "unconfigured",
    canConfigureModel: true,
    onConfigureModel: fn(),
  },
});

export const AskAdmin = meta.story({
  name: "Ask an admin",
  args: {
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
