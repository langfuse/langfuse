import { toast } from "sonner";
import {
  ErrorNotification,
  type ErrorNotificationAction,
} from "@/src/features/notifications/ErrorNotification";
import { type ToastErrorAnalytics } from "@/src/features/notifications/toastAnalytics";

export interface ShowErrorToastOptions {
  id?: string | number;
  replacesToastId?: string | number;
  onAfterDismiss?: () => void;
  action?: ErrorNotificationAction;
}

const toastErrorStyleProps = {
  border: "1px solid hsl(var(--destructive))",
  backgroundColor: "hsl(var(--destructive))",
};

// `--light-yellow` is a tint with baked-in alpha, meant to sit on top of a
// solid surface. A toast floats over arbitrary page content, so the tint is
// layered over an opaque background here rather than used as the background
// itself — otherwise the page shows through the toast.
const toastWarningStyleProps = {
  border: "1px solid var(--dark-yellow)",
  backgroundColor: "hsl(var(--background))",
  backgroundImage: "linear-gradient(var(--light-yellow), var(--light-yellow))",
};

export const showErrorToast = (
  error: string,
  description: string,
  analytics: ToastErrorAnalytics,
  type: "WARNING" | "ERROR" = "ERROR",
  path?: string,
  traceId?: string,
  source: "application" | "trpc" = "application",
  options?: ShowErrorToastOptions,
) => {
  if (options?.replacesToastId !== undefined) {
    toast.dismiss(options.replacesToastId);
  }

  return toast.custom(
    (t) => (
      <ErrorNotification
        error={error}
        description={description}
        type={type}
        source={source}
        path={path}
        traceId={traceId ?? analytics.errorId}
        analytics={analytics}
        action={options?.action}
        dismissToast={(toastId) => {
          toast.dismiss(toastId);
          options?.onAfterDismiss?.();
        }}
        toast={t}
      />
    ),
    {
      // Only include `id`/`onDismiss` when defined: Sonner's `toast.custom`
      // spreads `...data` over its auto-generated `id`, so an own
      // `id: undefined` key would overwrite it and break the close button.
      ...(options?.id !== undefined ? { id: options.id } : {}),
      ...(options?.onAfterDismiss !== undefined
        ? { onDismiss: options.onAfterDismiss }
        : {}),
      duration: Infinity,
      style: {
        padding: "1rem",
        borderRadius: "0.5rem",
        ...(type === "ERROR" ? toastErrorStyleProps : toastWarningStyleProps),
      },
    },
  );
};
