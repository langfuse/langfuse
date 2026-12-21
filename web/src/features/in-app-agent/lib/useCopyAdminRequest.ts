import { showErrorToast } from "@/src/features/notifications/showErrorToast";
import { showSuccessToast } from "@/src/features/notifications/showSuccessToast";
import { useCopyToClipboard } from "@/src/hooks/useCopyToClipboard.pure";

/**
 * Copies the request a member sends to an admin, reports the outcome with a
 * toast and exposes the copied state for the button label.
 */
export function useCopyAdminRequest() {
  const { copy, isCopied } = useCopyToClipboard({ successDuration: 2_000 });

  const copyRequest = (message: string) => {
    copy(message)
      .then(() => {
        // oxlint-disable-next-line typescript/no-deprecated -- Legacy copy confirmation toast.
        showSuccessToast({
          operation: "in_app_agent_admin_request.copy",
          title: "Request copied",
          description: "Paste it into a message to your admin.",
        });
      })
      .catch(() => {
        showErrorToast("Copy failed", "Could not write to the clipboard.", {
          operation: "in_app_agent_admin_request.copy",
          errorOrigin: "frontend",
          errorCategory: "permission",
        });
      });
  };

  return { copyRequest, isRequestCopied: isCopied };
}
