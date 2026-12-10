import { showSuccessToast } from "@/src/features/notifications/showSuccessToast";
import { useCopyToClipboard } from "@/src/hooks/useCopyToClipboard";

/**
 * Copies the request a member sends to an admin, confirms it with a toast and
 * reports the copied state for the button label.
 */
export function useCopyAdminRequest() {
  const { copy, isCopied } = useCopyToClipboard({ successDuration: 2_000 });

  const copyRequest = (message: string) => {
    copy(message)
      .then(() => {
        showSuccessToast({
          operation: "in_app_agent_admin_request.copy",
          title: "Request copied",
          description: "Paste it into a message to your admin.",
        });
      })
      .catch(() => undefined);
  };

  return { copyRequest, isRequestCopied: isCopied };
}
