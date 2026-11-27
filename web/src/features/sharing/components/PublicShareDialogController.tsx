import { type ReactNode } from "react";

import { DialogController } from "@/src/components/design-system/DialogController/DialogController";
import { usePostHogClientCapture } from "@/src/features/posthog-analytics/usePostHogClientCapture";
import { PublicShareConfirmationDialog } from "@/src/features/sharing/components/PublicShareConfirmationDialog";
import { CreateProjectMemberDialogController } from "@/src/features/rbac/components/CreateProjectMemberDialogController";

/** Opens the confirmation; `onConfirm` publishes once the user agrees. */
export type OpenPublicShareDialog = (request: {
  onConfirm: () => void;
}) => void;

type PublicShareRequest = { onConfirm: () => void };

/**
 * Asks before a trace or session goes public, and offers inviting teammates
 * instead, which leaves it private. Wraps whatever triggers Make Public.
 */
export function PublicShareDialogController({
  kind,
  children,
}: {
  kind: "trace" | "session";
  children: (control: { openShareDialog: OpenPublicShareDialog }) => ReactNode;
}) {
  const capture = usePostHogClientCapture();
  return (
    <CreateProjectMemberDialogController
      surface={`${kind}_share`}
      // They are being invited to look at something, so Viewer is the start.
      defaultOrgRole="VIEWER"
    >
      {({ hasAccess: canInvite, openDialog: openInviteDialog }) => (
        <DialogController<PublicShareRequest>
          onDismiss={() => capture("public_share:dialog_cancel", { kind })}
          renderDialog={({ state: request, closeDialog }) => (
            <PublicShareConfirmationDialog
              kind={kind}
              onConfirm={() => {
                capture("public_share:dialog_confirm", { kind });
                closeDialog();
                request.onConfirm();
              }}
              onInvite={
                canInvite
                  ? () => {
                      capture("public_share:invite_instead_click", { kind });
                      closeDialog();
                      openInviteDialog();
                    }
                  : undefined
              }
            />
          )}
        >
          {({ openDialog }) => children({ openShareDialog: openDialog })}
        </DialogController>
      )}
    </CreateProjectMemberDialogController>
  );
}
