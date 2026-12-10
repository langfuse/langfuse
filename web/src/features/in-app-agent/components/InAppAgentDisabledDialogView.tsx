import { Dialog } from "@/src/components/design-system/Dialog/Dialog";
import { AIFeaturesDataUseDescription } from "@/src/features/organizations/components/AIFeaturesDataUseDescription";

const REQUIREMENT =
  "Langfuse Halo requires AI features to be enabled for this organization.";

type InAppAgentDisabledDialogViewProps =
  | {
      /** The viewer may change organization settings. */
      canEnable: true;
      isEnabling: boolean;
      onEnable: () => void;
    }
  | {
      canEnable: false;
      isRequestCopied: boolean;
      onCopyRequest: () => void;
      isEmailRequestPending: boolean;
      /** The organization's admins were emailed. */
      isEmailRequested: boolean;
      onEmailAdmins: () => void;
    };

/**
 * Dialog content; render it from a `DialogController`. Someone who can change
 * organization settings turns AI features on here; anyone else copies a
 * request for an administrator or emails the organization's admins.
 */
export function InAppAgentDisabledDialogView(
  props: InAppAgentDisabledDialogViewProps,
) {
  if (props.canEnable) {
    return (
      <Dialog
        title="Enable AI features"
        actions={[
          {
            label: "Enable AI features",
            loading: props.isEnabling,
            onClick: props.onEnable,
          },
        ]}
      >
        <Dialog.Body separators="top">
          <p>
            {REQUIREMENT} <AIFeaturesDataUseDescription short />
          </p>
        </Dialog.Body>
      </Dialog>
    );
  }

  return (
    <Dialog
      title="Enable AI features"
      // Two buttons at most: the header still closes the dialog.
      hideCloseButton
      actions={[
        {
          id: "copy-request",
          label: props.isRequestCopied ? "Copied" : "Copy request",
          variant: "secondary",
          onClick: props.onCopyRequest,
        },
        {
          id: "email-admins",
          label: props.isEmailRequested ? "Admins notified" : "Email admins",
          loading: props.isEmailRequestPending,
          disabled: props.isEmailRequested,
          onClick: props.onEmailAdmins,
        },
      ]}
    >
      <Dialog.Body separators="top">
        <p>
          {REQUIREMENT} Ask your organization administrator to enable AI
          features in organization settings.
        </p>
      </Dialog.Body>
    </Dialog>
  );
}
