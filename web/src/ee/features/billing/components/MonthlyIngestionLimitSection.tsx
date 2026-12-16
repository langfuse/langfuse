// Langfuse Cloud only

import { useState } from "react";
import { useSession } from "next-auth/react";
import { type Plan } from "@langfuse/shared";
import { Card } from "@/src/components/ui/card";
import { Button } from "@/src/components/ui/button";
import { Input } from "@/src/components/ui/input";
import { Label } from "@/src/components/ui/label";
import { Banner } from "@/src/components/design-system/Banner/Banner";
import { ConfirmationDialogController } from "@/src/components/design-system/ConfirmationDialogController/ConfirmationDialogController";
import { formatNumber } from "@/src/fns/formatting/formatNumber.pure";
import { api } from "@/src/utils/api";

const MAX_MONTHLY_INGESTION_LIMIT = 2_147_483_647;
const OVERAGE_USD_PER_100K_UNITS = 8;
const MONTHLY_INGESTION_CAP_SECTION_ID = "monthly-ingestion-cap";

function getNudgeStorageKey(orgId: string): string {
  return `langfuse:monthlyIngestionCapNudgeDismissed:${orgId}`;
}

function isNudgeDismissedInStorage(orgId: string): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.localStorage.getItem(getNudgeStorageKey(orgId)) === "true";
  } catch {
    return false;
  }
}

export function useMonthlyIngestionLimitNudge({
  orgId,
  enabled,
}: {
  orgId: string | undefined;
  enabled: boolean;
}) {
  const [dismissedOrgs, setDismissedOrgs] = useState<Record<string, boolean>>(
    {},
  );
  const { data } = api.cloudBilling.getMonthlyIngestionLimit.useQuery(
    { orgId: orgId ?? "" },
    { enabled: Boolean(enabled && orgId) },
  );

  const isDismissed = Boolean(
    orgId && (dismissedOrgs[orgId] || isNudgeDismissedInStorage(orgId)),
  );

  const visible = Boolean(
    enabled &&
    orgId &&
    !isDismissed &&
    data?.canSetLimit === true &&
    data.monthlyIngestionLimit === null,
  );

  const dismiss = () => {
    if (!orgId) return;
    try {
      window.localStorage.setItem(getNudgeStorageKey(orgId), "true");
    } catch {
      // Ignore storage errors (e.g. private browsing or quota limits)
    }
    setDismissedOrgs((prev) => ({ ...prev, [orgId]: true }));
  };

  const scrollToSection = () => {
    const section = document.getElementById(MONTHLY_INGESTION_CAP_SECTION_ID);
    section?.scrollIntoView({ behavior: "smooth", block: "start" });
    section?.focus({ preventScroll: true });
  };

  return { visible, dismiss, scrollToSection };
}

interface MonthlyIngestionLimitSectionProps {
  orgId: string;
  plan?: Plan;
}

type LimitData = {
  monthlyIngestionLimit: number | null;
  monthlyIngestionLimitState: "WARNING" | "BLOCKED" | null;
  currentCycleUsage: number;
  billingCycleResetDate: string;
  canSetLimit: boolean;
};

function estimateMonthlyOverageUsd(limit: number, plan?: Plan): number {
  const includedUnits = plan === "cloud:hobby" ? 50_000 : 100_000;
  return (
    (Math.max(0, limit - includedUnits) / 100_000) * OVERAGE_USD_PER_100K_UNITS
  );
}

function getProgressBarColorClass(
  state: LimitData["monthlyIngestionLimitState"],
): string {
  if (state === "BLOCKED") return "bg-destructive";
  if (state === "WARNING") return "bg-amber-500";
  return "bg-primary";
}

type Feedback = {
  variant: "success" | "error";
  message: string;
} | null;

function MonthlyIngestionLimitForm({
  orgId,
  plan,
  data,
  feedback,
  onFeedbackChange,
}: {
  orgId: string;
  plan?: Plan;
  data: LimitData;
  feedback: Feedback;
  onFeedbackChange: (feedback: Feedback) => void;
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

  const mutation = api.cloudBilling.setMonthlyIngestionLimit.useMutation({
    onSuccess: async () => {
      onFeedbackChange({
        variant: "success",
        message: "Monthly ingestion cap updated.",
      });
      await Promise.all([
        utils.cloudBilling.getMonthlyIngestionLimit.invalidate({ orgId }),
        updateSession(),
      ]);
    },
    onError: (error) => {
      onFeedbackChange({
        variant: "error",
        message: error.message || "Failed to update monthly ingestion cap.",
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
  const formattedCap =
    data.monthlyIngestionLimit !== null
      ? formatNumber(data.monthlyIngestionLimit, {
          minimumFractionDigits: 0,
          maximumFractionDigits: 0,
        })
      : null;
  const formattedCurrentUsageUsd = formatNumber(
    estimateMonthlyOverageUsd(data.currentCycleUsage, plan),
    { minimumFractionDigits: 0, maximumFractionDigits: 2 },
  );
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

  const estimatedUsd =
    parsedLimit !== null && isLimitValid
      ? estimateMonthlyOverageUsd(parsedLimit, plan)
      : null;

  const confirmText = `Current billing-cycle usage (${formattedUsage} units) already meets or exceeds ${desiredValue?.toLocaleString("en-US") ?? ""} units. Saving this cap will immediately pause new ingestion until you raise or remove it or the billing cycle resets on ${formattedResetDate}.`;

  const executeSave = async () => {
    onFeedbackChange(null);
    await mutation.mutateAsync({
      orgId,
      monthlyIngestionLimit: desiredValue,
    });
  };

  return (
    <ConfirmationDialogController
      title="Cap is at or below current usage"
      text={confirmText}
      confirmLabel="Confirm and save"
      variant="destructive"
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
                <p className="text-lg font-bold">{formattedUsage} units</p>
              </div>
              <div>
                <p className="text-muted-foreground text-xs">
                  Monthly ingestion cap
                </p>
                <p className="text-lg font-bold">
                  {formattedCap !== null ? `${formattedCap} units` : "No cap"}
                </p>
              </div>
              <div>
                <p className="text-muted-foreground text-xs">
                  Next billing cycle reset
                </p>
                <p className="text-lg font-bold">{formattedResetDate}</p>
              </div>
            </div>

            {data.monthlyIngestionLimit !== null && formattedCap !== null && (
              <div className="flex flex-col gap-1.5">
                <div className="flex justify-between text-xs">
                  <span>
                    {formattedUsage} of {formattedCap} units used (≈ $
                    {formattedCurrentUsageUsd}) this period
                  </span>
                  <span className="text-muted-foreground">
                    Email warning at 80% · Ingestion blocked at 100%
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

            {data.monthlyIngestionLimitState === "BLOCKED" && (
              <Banner
                variant="error"
                title="Ingestion suspended"
                actions={[
                  {
                    text: "Find and drop non-LLM spans",
                    href: "https://langfuse.com/faq/all/unwanted-http-database-spans#reduce-billable-units",
                  },
                ]}
              >
                This organization has reached its monthly ingestion cap. New
                traces, observations, scores, and facet results are rejected
                until you raise or remove the cap, or until the billing cycle
                resets on {formattedResetDate}.
              </Banner>
            )}

            <fieldset className="flex flex-col gap-3">
              <legend className="sr-only">Monthly ingestion cap mode</legend>
              <label className="flex cursor-pointer items-start gap-2.5">
                <input
                  type="radio"
                  name="monthly-ingestion-limit-mode"
                  value="none"
                  checked={mode === "none"}
                  onChange={() => {
                    setMode("none");
                    onFeedbackChange(null);
                  }}
                  className="mt-1"
                />
                <div className="flex flex-col">
                  <span className="text-sm font-bold">
                    No monthly ingestion cap
                  </span>
                  <span className="text-muted-foreground text-xs">
                    Ingest billable units without an organization-level cap.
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
                    onFeedbackChange(null);
                  }}
                  className="mt-1"
                />
                <div className="flex flex-col">
                  <span className="text-sm font-bold">
                    Monthly ingestion cap
                  </span>
                  <span className="text-muted-foreground text-xs">
                    Email organization admins at 80% and block new ingestion at
                    100% of the monthly billable-unit cap.
                  </span>
                </div>
              </label>
            </fieldset>

            {mode === "limited" && (
              <div className="flex max-w-md flex-col gap-1.5 pl-6">
                <Label htmlFor="monthly-ingestion-limit-input">
                  Monthly cap (billable units)
                </Label>
                <div className="flex items-center gap-2">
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
                      onFeedbackChange(null);
                    }}
                  />
                  {estimatedUsd !== null && (
                    <span className="text-muted-foreground text-xs whitespace-nowrap">
                      ≈ $
                      {formatNumber(estimatedUsd, {
                        minimumFractionDigits: 0,
                        maximumFractionDigits: 2,
                      })}{" "}
                      est.
                    </span>
                  )}
                </div>
                {limitInput.trim() !== "" && !isLimitValid && (
                  <p className="text-destructive text-xs">
                    Enter a positive whole number up to{" "}
                    {MAX_MONTHLY_INGESTION_LIMIT.toLocaleString("en-US")}.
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
                {mutation.isPending ? "Saving..." : "Save cap"}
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
  plan,
}: MonthlyIngestionLimitSectionProps) {
  const [feedbackState, setFeedbackState] = useState<{
    orgId: string;
    feedback: Feedback;
  } | null>(null);
  const feedback =
    feedbackState?.orgId === orgId ? feedbackState.feedback : null;
  const { data, isLoading, error } =
    api.cloudBilling.getMonthlyIngestionLimit.useQuery(
      { orgId },
      { enabled: Boolean(orgId) },
    );

  return (
    <div
      id={MONTHLY_INGESTION_CAP_SECTION_ID}
      tabIndex={-1}
      className="flex flex-col gap-2 pt-4 outline-hidden"
    >
      <div>
        <h3 className="font-bold">Monthly ingestion cap</h3>
        <p className="text-muted-foreground max-w-prose text-sm">
          Set an optional monthly cap on billable units (traces, observations,
          scores, and facet results) across all projects in this organization.
          The cap reconciles hourly, so up to about an hour of traffic can get
          past it before ingestion pauses.
        </p>
      </div>
      {isLoading && (
        <Card className="p-4">
          <span className="text-muted-foreground text-sm">
            Loading monthly ingestion cap...
          </span>
        </Card>
      )}
      {!isLoading && error && (
        <Banner variant="error">
          Failed to load monthly ingestion cap: {error.message}
        </Banner>
      )}
      {!isLoading && !error && data && !data.canSetLimit && (
        <Card className="p-4">
          <span className="text-muted-foreground text-sm">
            Monthly ingestion caps are available on paid plans.
          </span>
        </Card>
      )}
      {!isLoading && !error && data?.canSetLimit && (
        <MonthlyIngestionLimitForm
          key={`${data.monthlyIngestionLimit ?? "none"}-${data.monthlyIngestionLimitState ?? "ok"}`}
          orgId={orgId}
          plan={plan}
          data={data}
          feedback={feedback}
          onFeedbackChange={(next) =>
            setFeedbackState(next ? { orgId, feedback: next } : null)
          }
        />
      )}
    </div>
  );
}
