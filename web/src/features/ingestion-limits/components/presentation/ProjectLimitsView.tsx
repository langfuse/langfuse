import { type ComponentProps } from "react";
import { InlineButton } from "@/src/components/design-system/InlineButton/InlineButton";
import Header from "@/src/components/layouts/header";
import { IngestionLimitCards } from "./IngestionLimitCards";
import { OrganizationLimitsTable } from "./OrganizationLimitsTable";
import {
  INGESTION_LIMITS_DOCS_URL,
  type IngestionLimitView,
} from "./ingestionLimitDisplay";

export function ProjectLimitsView({
  projectLimits,
  organizationLimits,
  organizationSettingsHref,
  canEdit,
  onSet,
  onEdit,
  onDelete,
}: {
  projectLimits: IngestionLimitView[];
  organizationLimits: IngestionLimitView[];
  /** Null when the viewer cannot manage organization limits. */
  organizationSettingsHref: string | null;
} & Pick<
  ComponentProps<typeof IngestionLimitCards>,
  "canEdit" | "onSet" | "onEdit" | "onDelete"
>) {
  return (
    <div className="flex flex-col gap-8">
      <section className="flex flex-col gap-4">
        <div>
          <Header title="Ingestion limits" />
          <p className="text-muted-foreground text-sm">
            Cap the billable units this project can ingest. Once a limit is
            reached, traces, observations, and scores sent to the API are
            rejected until the window resets.{" "}
            <InlineButton text="Learn more" href={INGESTION_LIMITS_DOCS_URL} />
          </p>
        </div>
        <IngestionLimitCards
          limits={projectLimits}
          canEdit={canEdit}
          organizationSettingsHref={organizationSettingsHref}
          onSet={onSet}
          onEdit={onEdit}
          onDelete={onDelete}
        />
      </section>

      {organizationLimits.length > 0 ? (
        <section className="flex flex-col gap-4">
          <div>
            <Header title="Organization limits" />
            <p className="text-muted-foreground text-sm">
              Shared by all projects and enforced in addition to the limits
              above.{" "}
              {organizationSettingsHref ? (
                <InlineButton
                  text="Manage in organization settings"
                  href={organizationSettingsHref}
                />
              ) : null}
            </p>
          </div>
          <OrganizationLimitsTable limits={organizationLimits} />
        </section>
      ) : null}
    </div>
  );
}
