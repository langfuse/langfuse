import { useSession } from "next-auth/react";
import { useState, type ReactNode } from "react";

import { DialogController } from "@/src/components/design-system/DialogController/DialogController";
import { env } from "@/src/env.mjs";
import { InAppAgentDisabledDialogView } from "@/src/features/in-app-agent/components/InAppAgentDisabledDialogView";
import { type InAppAgentEntryPoint } from "@/src/features/in-app-agent/components/InAppAiAgentProvider";
import { showSuccessToast } from "@/src/features/notifications/showSuccessToast";
import { usePostHogClientCapture } from "@/src/features/posthog-analytics/usePostHogClientCapture";
import { useHasOrganizationAccess } from "@/src/features/rbac/utils/checkOrganizationAccess";
import { useCopyToClipboard } from "@/src/hooks/useCopyToClipboard";
import { api } from "@/src/utils/api";

const ADMIN_RECIPIENT_LIMIT = 10;
const REQUEST_SUBJECT = "Enable AI features in Langfuse";

function adminRequestMessage(organizationId: string) {
  const settingsUrl = `${window.location.origin}${env.NEXT_PUBLIC_BASE_PATH ?? ""}/organization/${organizationId}/settings`;

  return `Hi! Could you enable AI features for our Langfuse organization? You can turn them on in the organization settings: ${settingsUrl}\n\nThanks!`;
}

/**
 * Opens from any Halo entry point while the organization has AI features off.
 * Stays open while AI features are being enabled.
 */
export function InAppAgentDisabledDialogController({
  organizationId,
  onEnabled,
  children,
}: {
  organizationId: string | undefined;
  /** Called once AI features are on and the session knows it. */
  onEnabled: () => void;
  children: (control: {
    openDialog: (entryPoint: InAppAgentEntryPoint) => void;
  }) => ReactNode;
}) {
  // Covers the session refresh after the mutation as well.
  const [isEnabling, setIsEnabling] = useState(false);

  return (
    <DialogController<InAppAgentEntryPoint>
      onBeforeClose={() => !isEnabling}
      renderDialog={({ state: entryPoint, closeDialog }) => (
        <InAppAgentDisabledDialog
          organizationId={organizationId}
          entryPoint={entryPoint}
          isEnabling={isEnabling}
          onEnablingChange={setIsEnabling}
          onEnabled={() => {
            closeDialog();
            onEnabled();
          }}
        />
      )}
    >
      {({ openDialog }) => children({ openDialog })}
    </DialogController>
  );
}

function InAppAgentDisabledDialog({
  organizationId,
  entryPoint,
  isEnabling,
  onEnablingChange,
  onEnabled,
}: {
  organizationId: string | undefined;
  /** The entry point that opened the dialog. */
  entryPoint: InAppAgentEntryPoint;
  isEnabling: boolean;
  onEnablingChange: (isEnabling: boolean) => void;
  onEnabled: () => void;
}) {
  const { update: updateSession } = useSession();
  const capture = usePostHogClientCapture();
  const canEnable = useHasOrganizationAccess({
    organizationId,
    scope: "organization:update",
  });
  const canReadMembers = useHasOrganizationAccess({
    organizationId,
    scope: "organizationMembers:read",
  });
  const enableAIFeatures = api.organizations.update.useMutation();
  const { copy, isCopied } = useCopyToClipboard({ successDuration: 2_000 });
  const admins = api.members.allFromOrg.useQuery(
    {
      orgId: organizationId ?? "",
      roles: ["OWNER", "ADMIN"],
      page: 0,
      limit: ADMIN_RECIPIENT_LIMIT,
    },
    { enabled: !canEnable && canReadMembers && Boolean(organizationId) },
  );

  if (canEnable && organizationId) {
    const enable = async () => {
      onEnablingChange(true);
      try {
        await enableAIFeatures.mutateAsync({
          orgId: organizationId,
          aiFeaturesEnabled: true,
        });
        capture("in_app_agent:ai_features_enabled", { entryPoint });
        // The organization's setting is read from the session.
        await updateSession();
      } finally {
        onEnablingChange(false);
      }
      onEnabled();
    };

    return (
      <InAppAgentDisabledDialogView
        canEnable
        isEnabling={isEnabling}
        onEnable={() => {
          // The mutation reports its own error; the dialog stays for a retry.
          enable().catch(() => undefined);
        }}
      />
    );
  }

  const adminEmails = (admins.data?.memberships ?? []).flatMap((membership) =>
    membership.user.email ? [membership.user.email] : [],
  );

  return (
    <InAppAgentDisabledDialogView
      canEnable={false}
      canEmailAdmins={Boolean(organizationId) && adminEmails.length > 0}
      isRequestCopied={isCopied}
      onCopyRequest={() => {
        if (!organizationId) {
          return;
        }

        capture("in_app_agent:ai_features_admin_request", {
          method: "copy",
          entryPoint,
        });
        copy(adminRequestMessage(organizationId))
          .then(() => {
            showSuccessToast({
              operation: "in_app_agent_admin_request.copy",
              title: "Request copied",
              description: "Paste it into a message to your admin.",
            });
          })
          .catch(() => undefined);
      }}
      onEmailAdmins={() => {
        if (!organizationId) {
          return;
        }

        capture("in_app_agent:ai_features_admin_request", {
          method: "email",
          entryPoint,
        });
        window.location.href = `mailto:${adminEmails.join(",")}?subject=${encodeURIComponent(REQUEST_SUBJECT)}&body=${encodeURIComponent(adminRequestMessage(organizationId))}`;
      }}
    />
  );
}
