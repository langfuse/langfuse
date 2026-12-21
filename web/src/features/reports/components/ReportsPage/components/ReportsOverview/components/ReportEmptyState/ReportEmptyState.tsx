import { Sparkles } from "@langfuse/icons";
import { Button } from "@/src/components/design-system/Button/Button";
import { DisabledActionTooltip } from "@/src/components/design-system/DisabledActionTooltip/DisabledActionTooltip";
import { EmptyState } from "@/src/components/illustrations/EmptyState/EmptyState";
import { assertUnreachable } from "@/src/utils/types";

export const DEFAULT_NEW_REPORT_PROMPT =
  "Create a report summarizing the most notable trends, latency changes, and error patterns in my recent traces over the past 7 days, with supporting charts and linked trace examples.";

export type ReportOverviewHaloCta =
  | { status: "ready"; onPrefill: (prompt: string) => void }
  | { status: "unavailable"; reason: string };

type ReportEmptyStateProps = {
  haloCta: ReportOverviewHaloCta;
};

export function ReportEmptyState({ haloCta }: ReportEmptyStateProps) {
  return (
    <div className="flex flex-1 flex-col items-center-safe justify-center-safe overflow-y-auto px-4 pt-12 pb-24">
      <EmptyState size="lg">
        <EmptyState.Illustration
          drawing="reports"
          motion="subtle"
          backdrop="grid"
          accent="highlight"
        />
        <EmptyState.Title level="h2">No reports yet</EmptyState.Title>
        <EmptyState.Description>
          Ask Halo to analyze your traces and compile findings, live charts, and
          evidence tables into a shareable report.
        </EmptyState.Description>
        <EmptyState.Actions>
          <ReportEmptyHaloAction haloCta={haloCta} />
        </EmptyState.Actions>
      </EmptyState>
    </div>
  );
}

function ReportEmptyHaloAction({
  haloCta,
}: {
  haloCta: ReportOverviewHaloCta;
}) {
  if (haloCta.status === "ready") {
    return (
      <Button
        text="Create report with Halo"
        icon={Sparkles}
        onClick={() => haloCta.onPrefill(DEFAULT_NEW_REPORT_PROMPT)}
      />
    );
  }
  if (haloCta.status === "unavailable") {
    return (
      <DisabledActionTooltip label={haloCta.reason}>
        <Button text="Create report with Halo" icon={Sparkles} disabled />
      </DisabledActionTooltip>
    );
  }
  return assertUnreachable(haloCta);
}
