import { Dialog } from "@/src/components/design-system/Dialog/Dialog";
import { AIFeaturesDisabledNotice } from "@/src/features/organizations/components/AIFeaturesDisabledNotice";
import { useRequestFeatureFromAdmins } from "@/src/features/feature-enablement-requests/components/useRequestFeatureFromAdmins";
import { useHasOrganizationAccess } from "@/src/features/rbac/utils/checkOrganizationAccess";

/** Dialog content; render it from a `DialogController`. */
export function InAppAgentDisabledDialog({
  closeDialog,
  organizationId,
}: {
  closeDialog: () => void;
  organizationId?: string;
}) {
  const canUpdateOrgSettings = useHasOrganizationAccess({
    organizationId,
    scope: "organization:update",
  });
  const adminRequest = useRequestFeatureFromAdmins({
    organizationId,
    feature: "halo",
  });
  const canRequestFromAdmins = !canUpdateOrgSettings && Boolean(organizationId);
  const requestLabel = adminRequest.isRequested
    ? "Admins notified"
    : "Ask admins to enable";
  const actions = canRequestFromAdmins
    ? [
        {
          label: requestLabel,
          loading: adminRequest.isPending,
          disabled: adminRequest.isRequested,
          onClick: adminRequest.request,
        },
      ]
    : undefined;

  return (
    <Dialog
      title="AI features are disabled"
      closeLabel="Close"
      actions={actions}
    >
      <Dialog.Body>
        <AIFeaturesDisabledNotice
          organizationId={organizationId}
          onSettingsOpened={closeDialog}
        >
          Langfuse Halo requires AI features to be enabled for this
          organization.
        </AIFeaturesDisabledNotice>
      </Dialog.Body>
    </Dialog>
  );
}
