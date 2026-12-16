// Langfuse Cloud only

import { useState } from "react";
import { useSession } from "next-auth/react";
import { Card } from "@/src/components/ui/card";
import { Button } from "@/src/components/ui/button";
import { Input } from "@/src/components/ui/input";
import { Label } from "@/src/components/ui/label";
import { Banner } from "@/src/components/design-system/Banner/Banner";
import { ConfirmationDialogController } from "@/src/components/design-system/ConfirmationDialogController/ConfirmationDialogController";
import { formatNumber } from "@/src/fns/formatting/formatNumber.pure";
import { api } from "@/src/utils/api";

const MAX_MONTHLY_INGESTION_LIMIT = 2_147_483_647;

interface MonthlyIngestionLimitSectionProps {
  orgId: string;
}

type LimitData = {
  monthlyIngestionLimit: number | null;
  monthlyIngestionLimitState: "WARNING" | "BLOCKED" | null;
  currentCycleUsage: number;
  billingCycleResetDate: string;
  enforcementEnabled: boolean;
};

function getProgressBarColorClass(
  state: LimitData["monthlyIngestionLimitState"],
): string {
  if (state === "BLOCKED") return "bg-destructive";
  if (state === "WARNING") return "bg-amber-500";
  return "bg-primary";
}

function MonthlyIngestionLimitForm({
  orgId,
  data,
}: {
  orgId: string;
  data: LimitData;
}) {
  const { update: updateSession } = useSession();
  const utils = api.useUtils();

  const [mode, setMode] = useState<"none" | "limited">(
    data.monthlyIngestionLimit !== null ? "limited" : "none",
  );
  const [limitInput, setLimitInput] = useState<string>(
    data.monthlyIngestionLimit !== null
      ? String(data.monthlyIngestionLimit)
      : "",
  );
  const [feedback, setFeedback] = useState<{
    variant: "success" | "error";
    message: string;
  } | null>(null);

  const mutation = api.cloudBilling.setMonthlyIngestionLimit.useMutation({
    onSuccess: async () => {
      setFeedback({
        variant: "success",
        message: "Monthly ingestion limit updated.",
      });
      await Promise.all([
        utils.cloudBilling.getMonthlyIngestionLimit.invalidate({ orgId }),
        updateSession(),
      ]);
    },
    onError: (error) => {
      setFeedback({
        variant: "error",
        message: error.message || "Failed to update monthly ingestion limit.",
      });
    },
  });

  const parsedLimit =
    mode === "limited" && /^\d+$/.test(limitInput.trim())
      ? Number(limitInput.trim())
      : null;

  const isLimitValid =
    mode === "none" ||
    (parsedLimit !== null &&
      Number.isSafeInteger(parsedLimit) &&
      parsedLimit >= 1 &&
      parsedLimit <= MAX_MONTHLY_INGESTION_LIMIT);

  const desiredValue = mode === "none" ? null : parsedLimit;
  const hasChanges = desiredValue !== data.monthlyIngestionLimit;

  const formattedUsage = formatNumber(data.currentCycleUsage, {
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  });
  const formattedResetDate = new Date(
    data.billingCycleResetDate,
  ).toLocaleDateString("en-US", {
    year: "numeric",
    month: "long",
    day: "numeric",
    timeZone: "UTC",
  });

  const usagePercent =
    data.monthlyIngestionLimit && data.monthlyIngestionLimit > 0
      ? Math.min(
          (data.currentCycleUsage / data.monthlyIngestionLimit) * 100,
          100,
        )
      : 0;

  const confirmText = data.enforcementEnabled
    ? `Current billing-cycle usage (${formattedUsage} events) already meets or exceeds ${desiredValue?.toLocaleString() ?? ""} events. Saving this limit will immediately suspend new ingestion until you raise or remove the limit or the billing cycle resets on ${formattedResetDate}.`
    : `Current billing-cycle usage (${formattedUsage} events) already meets or exceeds ${desiredValue?.toLocaleString() ?? ""} events. Ingestion will not be blocked while enforcement is disabled, but will be suspended once enforcement is enabled.`;

  const executeSave = async () => {
    setFeedback(null);
    await mutation.mutateAsync({
      orgId,
      monthlyIngestionLimit: desiredValue,
    });
  };

  return (
    <ConfirmationDialogController
      title="Limit is at or below current usage"
      text={confirmText}
      confirmLabel="Confirm and save"
      variant={data.enforcementEnabled ? "destructive" : "default"}
      loading={mutation.isPending}
      onConfirm={executeSave}
    >
      {({ openDialog }) => (
        <Card className="p-4">
          <div className="flex flex-col gap-4">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div>
                <p className="text-muted-foreground text-xs">
                  Current billing-cycle usage
                </p>
                <p className="text-lg font-bold">{formattedUsage} events</p>
              </div>
              <div>
                <p className="text-muted-foreground text-xs">
                  Monthly ingestion limit
                </p>
                <p className="text-lg font-bold">
                  {data.monthlyIngestionLimit !== null
                    ? `${formatNumber(data.monthlyIngestionLimit, {
                        minimumFractionDigits: 0,
                        maximumFractionDigits: 0,
                      })} events`
                    : "No limit"}
                </p>
              </div>
              <div>
                <p className="text-muted-foreground text-xs">
                  Next billing cycle reset
                </p>
                <p className="text-lg font-bold">{formattedResetDate}</p>
              </div>
            </div>

            {data.monthlyIngestionLimit !== null && (
              <div className="flex flex-col gap-1.5">
                <div className="flex justify-between text-xs">
                  <span>
                    {formatNumber(
                      (data.currentCycleUsage / data.monthlyIngestionLimit) *
                        100,
                      { maximumFractionDigits: 1 },
                    )}
                    % of monthly limit
                  </span>
                  <span className="text-muted-foreground">
                    Warning at 80% · Ingestion blocked at 100%
                  </span>
                </div>
                <div
                  className="bg-muted h-2 w-full overflow-hidden rounded-full"
                  role="progressbar"
                  aria-valuenow={Math.round(usagePercent)}
                  aria-valuemin={0}
                  aria-valuemax={100}
                >
                  <div
                    className={`${getProgressBarColorClass(data.monthlyIngestionLimitState)} h-full rounded-full transition-all`}
                    style={{ width: `${usagePercent}%` }}
                  />
                </div>
              </div>
            )}

            {data.monthlyIngestionLimitState === "BLOCKED" &&
              data.enforcementEnabled && (
                <Banner variant="error" title="Ingestion suspended">
                  This organization has reached its monthly ingestion limit. New
                  traces, observations, and scores are rejected until you raise
                  or remove the limit, or until the billing cycle resets on{" "}
                  {formattedResetDate}.
                </Banner>
              )}

            {data.monthlyIngestionLimitState === "WARNING" && (
              <Banner
                variant="warning"
                title="Approaching monthly ingestion limit"
              >
                This organization has exceeded 80% of its configured monthly
                ingestion limit.
              </Banner>
            )}

            {data.monthlyIngestionLimit !== null &&
              !data.enforcementEnabled && (
                <Banner variant="info" title="Enforcement disabled">
                  Monthly ingestion limit enforcement is currently disabled on
                  this instance. Warnings are tracked, and ingestion will not be
                  suspended until enforcement is enabled.
                </Banner>
              )}

            <fieldset className="flex flex-col gap-3">
              <legend className="sr-only">Monthly ingestion limit mode</legend>
              <label className="flex cursor-pointer items-start gap-2.5">
                <input
                  type="radio"
                  name="monthly-ingestion-limit-mode"
                  value="none"
                  checked={mode === "none"}
                  onChange={() => {
                    setMode("none");
                    setFeedback(null);
                  }}
                  className="mt-1"
                />
                <div className="flex flex-col">
                  <span className="text-sm font-bold">
                    No monthly ingestion limit
                  </span>
                  <span className="text-muted-foreground text-xs">
                    Ingest billable events without an organization-level cap.
                  </span>
                </div>
              </label>

              <label className="flex cursor-pointer items-start gap-2.5">
                <input
                  type="radio"
                  name="monthly-ingestion-limit-mode"
                  value="limited"
                  checked={mode === "limited"}
                  onChange={() => {
                    setMode("limited");
                    setFeedback(null);
                  }}
                  className="mt-1"
                />
                <div className="flex flex-col">
                  <span className="text-sm font-bold">
                    Monthly ingestion limit
                  </span>
                  <span className="text-muted-foreground text-xs">
                    Warn organization admins at 80% and block new ingestion at
                    100% of the monthly billable-unit limit.
                  </span>
                </div>
              </label>
            </fieldset>

            {mode === "limited" && (
              <div className="flex max-w-sm flex-col gap-1.5 pl-6">
                <Label htmlFor="monthly-ingestion-limit-input">
                  Monthly limit (billable events)
                </Label>
                <Input
                  id="monthly-ingestion-limit-input"
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={MAX_MONTHLY_INGESTION_LIMIT}
                  step={1}
                  placeholder="e.g. 5000000"
                  value={limitInput}
                  onChange={(e) => {
                    setLimitInput(e.target.value);
                    setFeedback(null);
                  }}
                />
                {limitInput.trim() !== "" && !isLimitValid && (
                  <p className="text-destructive text-xs">
                    Enter a positive whole number up to{" "}
                    {MAX_MONTHLY_INGESTION_LIMIT.toLocaleString()}.
                  </p>
                )}
              </div>
            )}

            {feedback && (
              <Banner variant={feedback.variant}>{feedback.message}</Banner>
            )}

            <div className="flex justify-end">
              <Button
                type="button"
                onClick={() => {
                  if (!isLimitValid || !hasChanges) return;
                  if (
                    desiredValue !== null &&
                    desiredValue <= data.currentCycleUsage
                  ) {
                    openDialog();
                    return;
                  }
                  executeSave().catch(() => {});
                }}
                disabled={!hasChanges || !isLimitValid || mutation.isPending}
              >
                {mutation.isPending ? "Saving..." : "Save limit"}
              </Button>
            </div>
          </div>
        </Card>
      )}
    </ConfirmationDialogController>
  );
}

export function MonthlyIngestionLimitSection({
  orgId,
}: MonthlyIngestionLimitSectionProps) {
  const { data, isLoading, error } =
    api.cloudBilling.getMonthlyIngestionLimit.useQuery(
      { orgId },
      { enabled: Boolean(orgId) },
    );

  return (
    <div className="flex flex-col gap-2 pt-4">
      <div>
        <h3 className="font-bold">Monthly ingestion limit</h3>
        <p className="text-muted-foreground max-w-prose text-sm">
          Set an optional monthly cap on billable events (traces, observations,
          and scores) across all projects in this organization. Usage is
          reconciled hourly.
        </p>
      </div>
      {isLoading && (
        <Card className="p-4">
          <span className="text-muted-foreground text-sm">
            Loading monthly ingestion limit...
          </span>
        </Card>
      )}
      {!isLoading && error && (
        <Banner variant="error">
          Failed to load monthly ingestion limit: {error.message}
        </Banner>
      )}
      {!isLoading && !error && data && (
        <MonthlyIngestionLimitForm
          key={`${data.monthlyIngestionLimit ?? "none"}-${data.monthlyIngestionLimitState ?? "ok"}`}
          orgId={orgId}
          data={data}
        />
      )}
    </div>
  );
}
