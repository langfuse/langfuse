import { useId, type ComponentProps } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import * as z from "zod";
import { type Plan } from "@langfuse/shared";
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
import { api, reportNonTrpcError, type RouterOutputs } from "@/src/utils/api";
import { usePostHogClientCapture } from "@/src/features/posthog-analytics/usePostHogClientCapture";
import { showSuccessToast } from "@/src/features/notifications/showSuccessToast";
import { showToast } from "@/src/features/notifications/showToast";
import { classifyTrpcToastError } from "@/src/utils/trpcErrorClassification";
import { formatUsd } from "@/src/fns/formatting/formatUsd.pure";
import { pricingPlans } from "@/src/ee/features/billing/constants/pricingPlans";
import { Info } from "@langfuse/icons";

const MAX_UNIT_THRESHOLD = 1_000_000_000_000;
const LIST_PRICE_USD_PER_100K_UNITS = 8;
const DEFAULT_INCLUDED_UNITS = 100_000;

const spendAlertSchema = z.object({
  title: z
    .string()
    .min(1, "Title is required")
    .max(100, "Title must be less than 100 characters"),
  limit: z.coerce
    .number()
    .positive("Limit must be positive")
    .max(1000000, "Limit must be less than $1,000,000"),
});

const unitAlertSchema = z.object({
  title: z
    .string()
    .min(1, "Title is required")
    .max(100, "Title must be less than 100 characters"),
  limit: z.coerce
    .number()
    .int("Limit must be a whole number")
    .positive("Limit must be positive")
    .max(MAX_UNIT_THRESHOLD, "Limit must be at most 1,000,000,000,000"),
});

type SpendAlertFormInput = z.input<typeof spendAlertSchema>;
type SpendAlertFormOutput = z.output<typeof spendAlertSchema>;

type SpendAlertDialogState =
  | { mode: "create" }
  | {
      mode: "edit";
      alert: Pick<
        RouterOutputs["spendAlerts"]["getSpendAlerts"][number],
        "id" | "title" | "type" | "threshold" | "thresholdUnits"
      >;
    };

const getIncludedUnitsForPlan = (plan?: Plan): number => {
  if (!plan || !(plan in pricingPlans)) return DEFAULT_INCLUDED_UNITS;
  const planConfig = pricingPlans[plan as keyof typeof pricingPlans];
  return typeof planConfig.limits.units === "number"
    ? planConfig.limits.units
    : DEFAULT_INCLUDED_UNITS;
};

const getDefaultLimit = (
  state: SpendAlertDialogState,
  isUnits: boolean,
): number | undefined => {
  if (state.mode !== "edit") return undefined;
  return isUnits
    ? (state.alert.thresholdUnits ?? undefined)
    : parseFloat(state.alert.threshold.toString());
};

const getDialogTitle = (
  mode: SpendAlertDialogState["mode"],
  isUnits: boolean,
): string => {
  if (mode === "edit") {
    return isUnits ? "Edit usage alert" : "Edit Spend Alert";
  }
  return isUnits ? "Create usage alert" : "Create Spend Alert";
};

export function ConnectedSpendAlertDialogController({
  orgId,
  alertType = "SPEND",
  plan,
  onSuccess,
  children,
}: {
  orgId: string;
  alertType?: "SPEND" | "UNITS";
  plan?: Plan;
  onSuccess: () => void;
  children: ComponentProps<
    typeof DialogController<SpendAlertDialogState>
  >["children"];
}) {
  const capture = usePostHogClientCapture();
  const createMutation = api.spendAlerts.createSpendAlert.useMutation();
  const updateMutation = api.spendAlerts.updateSpendAlert.useMutation();
  const isSubmitting = createMutation.isPending || updateMutation.isPending;

  const onSubmit = async (
    state: SpendAlertDialogState,
    data: SpendAlertFormOutput,
    closeDialog: () => void,
  ) => {
    const effectiveType = state.mode === "edit" ? state.alert.type : alertType;
    const isUnits = effectiveType === "UNITS";
    const label = isUnits ? "usage" : "spend";

    try {
      if (state.mode === "edit") {
        await updateMutation.mutateAsync({
          orgId,
          id: state.alert.id,
          title: data.title,
          ...(isUnits
            ? { thresholdUnits: data.limit }
            : { threshold: data.limit }),
        });
        capture("spend_alert:updated", {
          orgId,
          alertId: state.alert.id,
          limit: data.limit,
        });
        showSuccessToast({
          operation: "spend_alert.update",
          title: `${isUnits ? "Usage" : "Spend"} alert updated successfully`,
          description: "",
        });
      } else {
        await createMutation.mutateAsync({
          orgId,
          title: data.title,
          type: effectiveType,
          ...(isUnits
            ? { thresholdUnits: data.limit }
            : { threshold: data.limit }),
        });
        capture("spend_alert:created", {
          orgId,
          limit: data.limit,
        });
        showSuccessToast({
          operation: "spend_alert.create",
          title: `${isUnits ? "Usage" : "Spend"} alert created successfully`,
          description: "",
        });
      }
      closeDialog();
      onSuccess();
    } catch (error) {
      reportNonTrpcError(error, "billing");
      showToast({
        type: "ERROR",
        title: `Failed to ${state.mode === "edit" ? "update" : "create"} ${label} alert. Please try again.`,
        analytics: classifyTrpcToastError(
          error,
          state.mode === "edit" ? "spend_alert.update" : "spend_alert.create",
        ),
      });
    }
  };

  return (
    <DialogController<SpendAlertDialogState>
      onBeforeClose={() => !isSubmitting}
      renderDialog={({ state, closeDialog }) => (
        <SpendAlertDialog
          state={state}
          alertType={state.mode === "edit" ? state.alert.type : alertType}
          plan={plan}
          isSubmitting={isSubmitting}
          onSubmit={(data) => onSubmit(state, data, closeDialog)}
        />
      )}
    >
      {children}
    </DialogController>
  );
}

function SpendAlertDialog({
  state,
  alertType,
  plan,
  isSubmitting,
  onSubmit,
}: {
  state: SpendAlertDialogState;
  alertType: "SPEND" | "UNITS";
  plan?: Plan;
  isSubmitting: boolean;
  onSubmit: (data: SpendAlertFormOutput) => Promise<void>;
}) {
  const formId = useId();
  const isUnits = alertType === "UNITS";
  const includedUnits = getIncludedUnitsForPlan(plan);

  const defaultLimit = getDefaultLimit(state, isUnits);
  const dialogTitle = getDialogTitle(state.mode, isUnits);

  const form = useForm<SpendAlertFormInput, undefined, SpendAlertFormOutput>({
    resolver: zodResolver(isUnits ? unitAlertSchema : spendAlertSchema),
    defaultValues: {
      title: state.mode === "edit" ? state.alert.title : "",
      limit: defaultLimit,
    },
  });

  const watchedLimit = form.watch("limit");
  const numericLimit = Number(watchedLimit);
  const showUnitEstimate =
    isUnits && Number.isFinite(numericLimit) && numericLimit > 0;
  const overageUnits = showUnitEstimate
    ? Math.max(0, numericLimit - includedUnits)
    : 0;
  const estimatedUsageUsd =
    (overageUnits / 100_000) * LIST_PRICE_USD_PER_100K_UNITS;

  return (
    <Dialog
      size="sm"
      title={dialogTitle}
      actions={[
        {
          label: state.mode === "edit" ? "Update Alert" : "Create Alert",
          loading: isSubmitting,
          type: "submit",
          form: formId,
        },
      ]}
    >
      <Dialog.Body>
        <p className="text-muted-foreground">
          {isUnits
            ? "Get notified by email when your organization's billable units (traces, observations, scores, and facet results) exceed a threshold."
            : "Get notified when your organization's spending exceeds a limit."}
        </p>
        <Form {...form}>
          <form
            id={formId}
            onSubmit={form.handleSubmit(onSubmit)}
            className="space-y-4"
          >
            <FormField
              control={form.control}
              name="title"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Alert Title</FormLabel>
                  <FormControl>
                    <Input placeholder="e.g., Production Alert" {...field} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name="limit"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>
                    {isUnits ? "Limit (billable units)" : "Limit (USD)"}
                  </FormLabel>
                  <FormControl>
                    <Input
                      type="number"
                      min={isUnits ? "1" : "0.01"}
                      step={isUnits ? "1" : "0.01"}
                      max={isUnits ? MAX_UNIT_THRESHOLD : 1000000}
                      placeholder={isUnits ? "100000" : "100.00"}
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
                  {showUnitEstimate ? (
                    <p className="text-muted-foreground text-xs">
                      {`≈ ${formatUsd(estimatedUsageUsd, { style: "adaptive" })} list-price usage estimate ($${LIST_PRICE_USD_PER_100K_UNITS} / 100k units above ${includedUnits.toLocaleString("en-US")} included; committed-spend or custom rates may differ).`}
                    </p>
                  ) : null}
                  <FormMessage />
                </FormItem>
              )}
            />
            <div className="text-muted-foreground text-xs">
              <div className="flex flex-row items-center">
                <Info size="sm" __rawClassName="mr-2" />
                <span className="font-bold">How it works</span>
              </div>
              <ul className="list-disc pl-5">
                {isUnits ? (
                  <>
                    <li>
                      Evaluated against billable units in the usage ledger
                      (traces, observations, scores, and facet results).
                    </li>
                    <li>Triggers once per billing period.</li>
                    <li>
                      Emails organization owners and admins with a per-project
                      breakdown.
                    </li>
                    <li>Evaluated hourly; ingestion is never interrupted.</li>
                  </>
                ) : (
                  <>
                    <li>
                      The limit is evaluated against your upcoming invoice
                      total, including base fee, running usage fees, discounts,
                      and taxes.
                    </li>
                    <li>Alerts trigger once per billing cycle.</li>
                    <li>
                      You will receive an email when the alert is triggered.
                    </li>
                    <li>Alerts are evaluated with a 90 minute delay.</li>
                  </>
                )}
              </ul>
            </div>
          </form>
        </Form>
      </Dialog.Body>
    </Dialog>
  );
}
