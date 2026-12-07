import { type ReactNode } from "react";
import { useSession } from "next-auth/react";

import { ConfirmationDialogController } from "@/src/components/design-system/ConfirmationDialogController/ConfirmationDialogController";
import { usePostHogClientCapture } from "@/src/features/posthog-analytics/usePostHogClientCapture";
import { api, reportNonTrpcError } from "@/src/utils/api";

import { type ConnectedAppRow } from "./connectedAppColumns";

/** DisconnectAppDialog confirms revoking a connected app and refreshes every connected apps list afterwards. */
export function DisconnectAppDialog({
  children,
  surface,
}: {
  children: (openDialog: (app: ConnectedAppRow) => void) => ReactNode;
  surface: "account" | "project";
}) {
  const session = useSession();
  const capture = usePostHogClientCapture();
  const utils = api.useUtils();
  const disconnect = api.oauth.disconnectApp.useMutation({
    onSuccess: () =>
      Promise.all([
        utils.oauth.myConnectedApps.invalidate(),
        utils.oauth.projectConnectedApps.invalidate(),
      ]),
  });

  return (
    <ConfirmationDialogController<ConnectedAppRow>
      title={(app) => `Disconnect ${app.client.name}?`}
      text={(app) =>
        `${app.client.name} loses access to ${app.project.name} immediately, for ${app.user.name ?? app.user.email ?? "this member"}. Its tokens stop working, and it has to ask for permission again to reconnect.`
      }
      confirmLabel="Disconnect"
      variant="destructive"
      noCapture
      loading={disconnect.isPending}
      error={disconnect.error?.message}
      onAfterDismiss={disconnect.reset}
      onConfirm={async (app) => {
        try {
          await disconnect.mutateAsync({ grantId: app.id });
          capture("connected_apps:disconnect", {
            surface,
            isOwnConnection: app.user.id === session.data?.user?.id,
          });
        } catch (error) {
          reportNonTrpcError(error, "oauth-connected-apps");
          throw error;
        }
      }}
    >
      {({ openDialog }) => children(openDialog)}
    </ConfirmationDialogController>
  );
}
