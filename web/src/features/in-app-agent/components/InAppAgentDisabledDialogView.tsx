import { Dialog } from "@/src/components/design-system/Dialog/Dialog";
import { useAIFeaturesDataUseText } from "@/src/features/organizations/hooks/useAIFeaturesDataUseText";
import { SquareArrowOutUpRight } from "@langfuse/icons";

const REQUIREMENT =
  "To use Langfuse Halo, enable AI features for this organization or select a Halo LLM connection in settings.";

type AdminRequestActionsProps = {
  isRequestCopied: boolean;
  onCopyRequest: () => void;
  isEmailRequestPending: boolean;
  /** The organization's admins were emailed. */
  isEmailRequested: boolean;
  onEmailAdmins: () => void;
};

type InAppAgentDisabledDialogViewProps =
  | {
      mode?: "ai_features_disabled";
      /** The viewer may change organization settings. */
      canEnable: true;
      isEnabling: boolean;
      onEnable: () => void;
      onConfigureModel?: () => void;
    }
  | ({
      mode?: "ai_features_disabled";
      canEnable: false;
      /** Viewer can configure a project Halo LLM connection even without org settings access. */
      canConfigureModel?: boolean;
      onConfigureModel?: () => void;
    } & AdminRequestActionsProps)
  | ({
      mode: "blocked";
      blockedScope: "project" | "organization";
      blockMessage: string;
      canManageBinding: boolean;
      onConfigureModel?: () => void;
    } & Partial<AdminRequestActionsProps>)
  | ({
      mode: "unconfigured";
      canConfigureModel: boolean;
      onConfigureModel?: () => void;
    } & Partial<AdminRequestActionsProps>);

/**
 * Dialog content; render it from a `DialogController`. Explains both Halo
 * enablement paths (AI features or a Halo LLM connection), surfaces broken
 * bindings without silent fallback, and distinguishes admin vs non-admin flows.
 */
export function InAppAgentDisabledDialogView(
  props: InAppAgentDisabledDialogViewProps,
) {
  const dataUseText = useAIFeaturesDataUseText({ short: true });

  if (props.mode === "blocked") {
    const scopeLabel =
      props.blockedScope === "project"
        ? "project Halo override"
        : "organization Halo default";

    if (props.canManageBinding && props.onConfigureModel) {
      return (
        <Dialog
          title="Halo LLM connection unavailable"
          actions={[
            {
              id: "manage-halo-model",
              label: "Manage Halo model",
              onClick: props.onConfigureModel,
            },
          ]}
        >
          <Dialog.Body separators="top">
            <p>{props.blockMessage}</p>
            <p className="text-muted-foreground mt-2 text-sm">
              Halo will not switch to another model while this {scopeLabel} is
              unavailable. Select a new LLM connection or clear the {scopeLabel}{" "}
              in settings.
            </p>
          </Dialog.Body>
        </Dialog>
      );
    }

    return (
      <Dialog
        title="Halo LLM connection unavailable"
        hideCloseButton
        actions={[
          {
            id: "copy-request",
            label: props.isRequestCopied ? "Copied" : "Copy request",
            variant: "secondary",
            onClick: props.onCopyRequest ?? (() => undefined),
          },
          {
            id: "email-admins",
            label: props.isEmailRequested ? "Admins notified" : "Email admins",
            loading: props.isEmailRequestPending,
            disabled: props.isEmailRequested,
            onClick: props.onEmailAdmins ?? (() => undefined),
          },
        ]}
      >
        <Dialog.Body separators="top">
          <p>{props.blockMessage}</p>
          <p className="text-muted-foreground mt-2 text-sm">
            Ask an administrator to select a valid LLM connection or clear the{" "}
            {scopeLabel} in settings.
          </p>
        </Dialog.Body>
      </Dialog>
    );
  }

  if (props.mode === "unconfigured") {
    if (props.canConfigureModel && props.onConfigureModel) {
      return (
        <Dialog
          title="Configure Halo model"
          actions={[
            {
              id: "configure-halo-model",
              label: "Configure Halo model",
              onClick: props.onConfigureModel,
            },
          ]}
        >
          <Dialog.Body separators="top">
            <p>
              No default instance model is configured for Halo on this
              deployment. Select an LLM connection for Halo in settings to start
              using it.
            </p>
          </Dialog.Body>
        </Dialog>
      );
    }

    return (
      <Dialog
        title="Configure Halo model"
        hideCloseButton
        actions={[
          {
            id: "copy-request",
            label: props.isRequestCopied ? "Copied" : "Copy request",
            variant: "secondary",
            onClick: props.onCopyRequest ?? (() => undefined),
          },
          {
            id: "email-admins",
            label: props.isEmailRequested ? "Admins notified" : "Email admins",
            loading: props.isEmailRequestPending,
            disabled: props.isEmailRequested,
            onClick: props.onEmailAdmins ?? (() => undefined),
          },
        ]}
      >
        <Dialog.Body separators="top">
          <p>
            No default instance model is configured for Halo on this deployment.
            Ask an administrator to select a Halo LLM connection in settings.
          </p>
        </Dialog.Body>
      </Dialog>
    );
  }

  if (props.canEnable) {
    return (
      <Dialog
        title="Enable Langfuse Halo"
        actions={[
          ...(props.onConfigureModel
            ? [
                {
                  id: "configure-halo-model",
                  label: "Select LLM connection",
                  variant: "secondary" as const,
                  disabled: props.isEnabling,
                  onClick: props.onConfigureModel,
                },
              ]
            : []),
          {
            id: "enable-ai-features",
            label: "Enable AI features",
            loading: props.isEnabling,
            onClick: props.onEnable,
          },
        ]}
      >
        <Dialog.Body separators="top">
          <p>
            {REQUIREMENT}{" "}
            {dataUseText.map((segment) => {
              if (segment.type === "link") {
                return (
                  <a
                    key={segment.href}
                    href={segment.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-primary inline-flex items-center gap-1 hover:underline"
                  >
                    {segment.label}
                    <SquareArrowOutUpRight size="sm" />
                  </a>
                );
              }
              return segment.content;
            })}
          </p>
        </Dialog.Body>
      </Dialog>
    );
  }

  if (props.canConfigureModel && props.onConfigureModel) {
    return (
      <Dialog
        title="Enable Langfuse Halo"
        hideCloseButton
        actions={[
          {
            id: "copy-request",
            label: props.isRequestCopied ? "Copied" : "Copy request",
            variant: "secondary",
            onClick: props.onCopyRequest,
          },
          {
            id: "configure-halo-model",
            label: "Select LLM connection",
            onClick: props.onConfigureModel,
          },
        ]}
      >
        <Dialog.Body separators="top">
          <p>
            {REQUIREMENT} You can select an LLM connection for this project now,
            or ask an organization administrator to enable AI features.
          </p>
        </Dialog.Body>
      </Dialog>
    );
  }

  return (
    <Dialog
      title="Enable Langfuse Halo"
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
          features or configure a Halo LLM connection in settings.
        </p>
      </Dialog.Body>
    </Dialog>
  );
}
