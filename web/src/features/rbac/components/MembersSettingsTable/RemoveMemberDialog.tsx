import { Dialog } from "@/src/components/design-system/Dialog/Dialog";
import { FormError } from "@/src/components/design-system/FormError/FormError";

export function RemoveMemberDialog({
  memberLabel,
  isCurrentUser,
  isPending,
  error,
  onConfirm,
}: {
  memberLabel: string;
  isCurrentUser: boolean;
  isPending: boolean;
  error?: string | null;
  onConfirm: () => void;
}) {
  const title = isCurrentUser ? "Leave organization" : "Remove member";
  const confirmLabel = isCurrentUser ? "Leave organization" : "Remove member";
  const description = isCurrentUser
    ? "You will lose access to this organization and its projects until someone invites you again."
    : `Remove ${memberLabel} from this organization? They will lose access to its projects and API keys until invited again.`;

  return (
    <Dialog
      size="sm"
      noCapture
      requireExplicitClose={isPending}
      title={title}
      actions={[
        {
          label: confirmLabel,
          variant: "destructive",
          loading: isPending,
          onClick: onConfirm,
        },
      ]}
    >
      <Dialog.Body>
        <p className="text-muted-foreground text-sm">{description}</p>
        <FormError message={error} announce />
      </Dialog.Body>
    </Dialog>
  );
}
