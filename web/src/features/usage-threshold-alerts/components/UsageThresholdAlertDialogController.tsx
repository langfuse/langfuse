import { useId, type ComponentProps } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import * as z from "zod";
import { Info } from "@langfuse/icons";
import { Dialog } from "@/src/components/design-system/Dialog/Dialog";
import { DialogController } from "@/src/components/design-system/DialogController/DialogController";
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/src/components/ui/form";
import { Input } from "@/src/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/src/components/ui/select";
import { api, reportNonTrpcError } from "@/src/utils/api";
import { usePostHogClientCapture } from "@/src/features/posthog-analytics/usePostHogClientCapture";
import { showSuccessToast } from "@/src/features/notifications/showSuccessToast";
import { showToast } from "@/src/features/notifications/showToast";
import { classifyTrpcToastError } from "@/src/utils/trpcErrorClassification";
import { type UsageThresholdAlertRow } from "./UsageThresholdAlertsTable";

const ORG_SCOPE_VALUE = "__organization__";
const MAX_THRESHOLD = 1_000_000_000_000;

const usageThresholdAlertFormSchema = z.object({
  title: z
    .string()
    .trim()
    .min(1, "Title is required")
    .max(100, "Title must be less than 100 characters"),
  scope: z.string().min(1),
  period: z.enum(["BILLING_MONTH", "DAY"]),
  threshold: z.coerce
    .number()
    .int("Threshold must be a whole number")
    .positive("Threshold must be positive")
    .max(MAX_THRESHOLD, "Threshold must be at most 1,000,000,000,000"),
});

type UsageThresholdAlertFormInput = z.input<
  typeof usageThresholdAlertFormSchema
>;
type UsageThresholdAlertFormOutput = z.output<
  typeof usageThresholdAlertFormSchema
>;

export type UsageThresholdAlertDialogState =
  | { mode: "create" }
  | { mode: "edit"; alert: UsageThresholdAlertRow };

export type UsageThresholdAlertTarget =
  | {
      scope: "organization";
      orgId: string;
      projects: Array<{ id: string; name: string }>;
    }
  | {
      scope: "project";
      projectId: string;
    };

const getDefaultScope = (
  target: UsageThresholdAlertTarget,
  state: UsageThresholdAlertDialogState,
): string => {
  if (target.scope === "project") return target.projectId;
  if (state.mode === "edit" && state.alert.projectId) {
    return state.alert.projectId;
  }
  return ORG_SCOPE_VALUE;
};

const getToastOperation = (
  target: UsageThresholdAlertTarget,
  mode: UsageThresholdAlertDialogState["mode"],
) => {
  if (target.scope === "organization") {
    return mode === "edit"
      ? ("usageThresholdAlerts.updateForOrg" as const)
      : ("usageThresholdAlerts.createForOrg" as const);
  }
  return mode === "edit"
    ? ("usageThresholdAlerts.updateForProject" as const)
    : ("usageThresholdAlerts.createForProject" as const);
};

export function UsageThresholdAlertDialogController({
  target,
  onSuccess,
  children,
}: {
  target: UsageThresholdAlertTarget;
  onSuccess: () => void;
  children: ComponentProps<
    typeof DialogController<UsageThresholdAlertDialogState>
  >["children"];
}) {
  const capture = usePostHogClientCapture();
  const createForOrg = api.usageThresholdAlerts.createForOrg.useMutation();
  const updateForOrg = api.usageThresholdAlerts.updateForOrg.useMutation();
  const createForProject =
    api.usageThresholdAlerts.createForProject.useMutation();
  const updateForProject =
    api.usageThresholdAlerts.updateForProject.useMutation();

  const isSubmitting =
    createForOrg.isPending ||
    updateForOrg.isPending ||
    createForProject.isPending ||
    updateForProject.isPending;

  const onSubmit = async (
    state: UsageThresholdAlertDialogState,
    data: UsageThresholdAlertFormOutput,
    closeDialog: () => void,
  ) => {
    const operation = getToastOperation(target, state.mode);
    try {
      if (target.scope === "organization") {
        const projectId = data.scope === ORG_SCOPE_VALUE ? null : data.scope;
        if (state.mode === "edit") {
          await updateForOrg.mutateAsync({
            orgId: target.orgId,
            id: state.alert.id,
            title: data.title,
            threshold: data.threshold,
            period: data.period,
            projectId,
          });
          capture("usage_threshold_alert:updated", {
            orgId: target.orgId,
            alertId: state.alert.id,
            period: data.period,
            scope: projectId ? "project" : "organization",
          });
          showSuccessToast({
            operation,
            title: "Usage threshold alert updated",
            description: "",
          });
        } else {
          await createForOrg.mutateAsync({
            orgId: target.orgId,
            title: data.title,
            threshold: data.threshold,
            period: data.period,
            projectId,
          });
          capture("usage_threshold_alert:created", {
            orgId: target.orgId,
            period: data.period,
            scope: projectId ? "project" : "organization",
          });
          showSuccessToast({
            operation,
            title: "Usage threshold alert created",
            description: "",
          });
        }
      } else if (state.mode === "edit") {
        await updateForProject.mutateAsync({
          projectId: target.projectId,
          id: state.alert.id,
          title: data.title,
          threshold: data.threshold,
          period: data.period,
        });
        capture("usage_threshold_alert:updated", {
          projectId: target.projectId,
          alertId: state.alert.id,
          period: data.period,
          scope: "project",
        });
        showSuccessToast({
          operation,
          title: "Usage threshold alert updated",
          description: "",
        });
      } else {
        await createForProject.mutateAsync({
          projectId: target.projectId,
          title: data.title,
          threshold: data.threshold,
          period: data.period,
        });
        capture("usage_threshold_alert:created", {
          projectId: target.projectId,
          period: data.period,
          scope: "project",
        });
        showSuccessToast({
          operation,
          title: "Usage threshold alert created",
          description: "",
        });
      }
      closeDialog();
      onSuccess();
    } catch (error) {
      reportNonTrpcError(error, "usage-threshold-alerts");
      showToast({
        type: "ERROR",
        title: `Failed to ${state.mode === "edit" ? "update" : "create"} usage threshold alert. Please try again.`,
        analytics: classifyTrpcToastError(error, operation),
      });
    }
  };

  return (
    <DialogController<UsageThresholdAlertDialogState>
      onBeforeClose={() => !isSubmitting}
      renderDialog={({ state, closeDialog }) => (
        <UsageThresholdAlertDialog
          state={state}
          target={target}
          isSubmitting={isSubmitting}
          onSubmit={(data) => onSubmit(state, data, closeDialog)}
        />
      )}
    >
      {children}
    </DialogController>
  );
}

function UsageThresholdAlertDialog({
  state,
  target,
  isSubmitting,
  onSubmit,
}: {
  state: UsageThresholdAlertDialogState;
  target: UsageThresholdAlertTarget;
  isSubmitting: boolean;
  onSubmit: (data: UsageThresholdAlertFormOutput) => Promise<void>;
}) {
  const formId = useId();
  const defaultScope = getDefaultScope(target, state);

  const form = useForm<
    UsageThresholdAlertFormInput,
    undefined,
    UsageThresholdAlertFormOutput
  >({
    resolver: zodResolver(usageThresholdAlertFormSchema),
    defaultValues: {
      title: state.mode === "edit" ? state.alert.title : "",
      scope: defaultScope,
      period: state.mode === "edit" ? state.alert.period : "BILLING_MONTH",
      threshold: state.mode === "edit" ? state.alert.threshold : undefined,
    },
  });

  return (
    <Dialog
      size="sm"
      title={
        state.mode === "edit"
          ? "Edit usage threshold alert"
          : "Create usage threshold alert"
      }
      actions={[
        {
          label: state.mode === "edit" ? "Update alert" : "Create alert",
          loading: isSubmitting,
          type: "submit",
          form: formId,
        },
      ]}
    >
      <Dialog.Body>
        <p className="text-muted-foreground text-sm">
          Get notified by email when billable units (traces, observations,
          scores, and facet results) exceed a threshold.
        </p>
        <Form {...form}>
          <form
            id={formId}
            onSubmit={form.handleSubmit(onSubmit)}
            className="flex flex-col gap-4"
          >
            <FormField
              control={form.control}
              name="title"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Alert title</FormLabel>
                  <FormControl>
                    <Input
                      placeholder="e.g., Monthly budget warning"
                      {...field}
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            {target.scope === "organization" && (
              <FormField
                control={form.control}
                name="scope"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Scope</FormLabel>
                    <Select onValueChange={field.onChange} value={field.value}>
                      <FormControl>
                        <SelectTrigger>
                          <SelectValue placeholder="Select scope" />
                        </SelectTrigger>
                      </FormControl>
                      <SelectContent>
                        <SelectItem value={ORG_SCOPE_VALUE}>
                          Entire organization
                        </SelectItem>
                        {target.projects.map((project) => (
                          <SelectItem key={project.id} value={project.id}>
                            {`Project: ${project.name}`}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <FormMessage />
                  </FormItem>
                )}
              />
            )}

            <FormField
              control={form.control}
              name="period"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Period</FormLabel>
                  <Select onValueChange={field.onChange} value={field.value}>
                    <FormControl>
                      <SelectTrigger>
                        <SelectValue placeholder="Select period" />
                      </SelectTrigger>
                    </FormControl>
                    <SelectContent>
                      <SelectItem value="BILLING_MONTH">
                        Current billing month
                      </SelectItem>
                      <SelectItem value="DAY">Daily (UTC)</SelectItem>
                    </SelectContent>
                  </Select>
                  <FormMessage />
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name="threshold"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Threshold (billable units)</FormLabel>
                  <FormControl>
                    <Input
                      type="number"
                      min="1"
                      step="1"
                      max={MAX_THRESHOLD}
                      placeholder="100000"
                      name={field.name}
                      onBlur={field.onBlur}
                      ref={field.ref}
                      onChange={field.onChange}
                      value={
                        typeof field.value === "number" ||
                        typeof field.value === "string"
                          ? field.value
                          : ""
                      }
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            <div className="text-muted-foreground text-xs">
              <div className="flex flex-row items-center gap-1.5">
                <Info size="sm" />
                <span className="font-bold">How it works</span>
              </div>
              <ul className="mt-1 list-disc pl-5">
                <li>
                  Counts billable units directly from Langfuse&apos;s usage
                  ledger (traces, observations, scores, and facet results).
                </li>
                <li>
                  Works with all billing arrangements, including AWS Marketplace
                  and self-hosted deployments.
                </li>
                <li>
                  Triggers at most once per period and emails{" "}
                  {target.scope === "organization"
                    ? "organization owners and admins (with a per-project breakdown for org-wide alerts)"
                    : "project owners and admins"}
                  .
                </li>
                <li>Evaluated hourly; ingestion is never interrupted.</li>
              </ul>
            </div>
          </form>
        </Form>
      </Dialog.Body>
    </Dialog>
  );
}
