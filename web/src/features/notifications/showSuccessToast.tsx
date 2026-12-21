import { toast } from "sonner";
import {
  SuccessNotification,
  type SuccessNotificationProps,
} from "@/src/features/notifications/SuccessNotification";

/**
 * @deprecated Prefer inline UI feedback (a visible state update or micro-confirmation such as `CopyIconButton`); see `error-feedback.md`. Only use for off-screen or destructive-exit actions where no inline surface exists.
 */
export const showSuccessToast = ({
  duration = 5000,
  ...params
}: Omit<SuccessNotificationProps, "onDismiss"> & { duration?: number }) => {
  return toast.custom(
    (t) => (
      <SuccessNotification {...params} onDismiss={() => toast.dismiss(t)} />
    ),
    {
      duration,
      style: {
        padding: "1rem",
        border: "1px solid var(--dark-green)",
        borderRadius: "0.5rem",
        backgroundColor: "var(--dark-green)",
      },
    },
  );
};
