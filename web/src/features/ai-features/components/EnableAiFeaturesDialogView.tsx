import { Callout } from "@/src/components/design-system/Callout/Callout";
import { Dialog } from "@/src/components/design-system/Dialog/Dialog";
import { useLangfuseCloudRegion } from "@/src/features/organizations/hooks";
import {
  AI_FEATURES_CLOUD_DATA_USE,
  useAIFeaturesDataUseText,
} from "@/src/features/organizations/hooks/useAIFeaturesDataUseText";
import { ShieldCheck, SquareArrowOutUpRight } from "@langfuse/icons";

export const HALO_REQUIREMENT =
  "Langfuse Halo requires AI features to be enabled for this organization.";

type EnableAiFeaturesDialogViewProps = {
  /** One sentence naming what needs AI features. */
  requirement: string;
} & (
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
    }
);

function CloudDataUseCallout() {
  return (
    <Callout variant="info" align="top" icon={ShieldCheck} actions={[]}>
      <p>{AI_FEATURES_CLOUD_DATA_USE}</p>
    </Callout>
  );
}

/**
 * Dialog content; render it from a `DialogController`. Someone who can change
 * organization settings turns AI features on here; anyone else copies a
 * request for an administrator or emails the organization's admins.
 */
export function EnableAiFeaturesDialogView(
  props: EnableAiFeaturesDialogViewProps,
) {
  const dataUseText = useAIFeaturesDataUseText({ short: true });
  const { isLangfuseCloud } = useLangfuseCloudRegion();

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
            {props.requirement}{" "}
            {dataUseText.map((segment) => {
              if (segment.type === "link") {
                return (
                  <a
                    key={segment.href}
                    href={segment.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1"
                  >
                    {segment.label}
                    <SquareArrowOutUpRight size="sm" />
                  </a>
                );
              }
              return segment.content;
            })}
          </p>
          {isLangfuseCloud ? <CloudDataUseCallout /> : null}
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
          {props.requirement} Ask your organization administrator to enable AI
          features in organization settings.
        </p>
        {isLangfuseCloud ? <CloudDataUseCallout /> : null}
      </Dialog.Body>
    </Dialog>
  );
}
