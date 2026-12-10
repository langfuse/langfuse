import { fn } from "storybook/test";

import preview from "../../../../.storybook/preview";
import { Button } from "@/src/components/design-system/Button/Button";
import { DialogController } from "@/src/components/design-system/DialogController/DialogController";
import { InAppAgentDisabledDialogView } from "./InAppAgentDisabledDialogView";

type InAppAgentDisabledDialogViewProps = Parameters<
  typeof InAppAgentDisabledDialogView
>[0];

function InAppAgentDisabledDialogDemo(
  props: InAppAgentDisabledDialogViewProps,
) {
  return (
    <DialogController<true>
      initialState={() => true}
      renderDialog={() => <InAppAgentDisabledDialogView {...props} />}
    >
      {({ openDialog }) => (
        <Button onClick={() => openDialog(true)} text="Open dialog" />
      )}
    </DialogController>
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
});
