import { TriangleAlert } from "@langfuse/icons";
import Link from "next/link";
import {
  formatResetTime,
  formatUnits,
  INTERVAL_LABELS,
  type IngestionLimitInterval,
} from "./ingestionLimitDisplay";

export type IngestionBlockedBannerViewProps = {
  scope: "organization" | "project";
  interval: IngestionLimitInterval;
  limitValue: number;
  resetsAtIso: string;
  /** Where the limit can be changed, and so whom to ask about it. */
  managedBy: "organization" | "project";
  /** Null when the viewer cannot change the limit. */
  settingsHref: string | null;
};

/** Top-of-page strip shown while a reached limit rejects a project's ingestion. */
export function IngestionBlockedBannerView({
  scope,
  interval,
  limitValue,
  resetsAtIso,
  managedBy,
  settingsHref,
}: IngestionBlockedBannerViewProps) {
  return (
    <div
      role="status"
      className="flex w-full items-start justify-center gap-1.5 border-b border-current/15 bg-red-700 px-4 py-1 text-sm text-white"
    >
      <span className="flex h-lh shrink-0 items-center">
        <TriangleAlert size="sm" aria-hidden="true" />
      </span>
      <p className="min-w-0">
        <span className="font-bold">Ingestion blocked.</span>{" "}
        {`This ${scope} reached its ${INTERVAL_LABELS[interval].toLowerCase()} limit of ${formatUnits(limitValue)} billable units. New data is rejected until ${formatResetTime(resetsAtIso)} UTC.`}{" "}
        {settingsHref ? (
          <Link
            href={settingsHref}
            className="font-bold whitespace-nowrap underline decoration-current/50 underline-offset-2 hover:decoration-current"
          >
            Manage limits
          </Link>
        ) : (
          `Ask ${managedBy === "organization" ? "an organization" : "a project"} admin to raise it.`
        )}
      </p>
    </div>
  );
}
