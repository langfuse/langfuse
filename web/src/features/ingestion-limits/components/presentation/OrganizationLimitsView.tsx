import { Plus } from "@langfuse/icons";
import { type ComponentProps } from "react";
import { Button } from "@/src/components/design-system/Button/Button";
import { InlineButton } from "@/src/components/design-system/InlineButton/InlineButton";
import Header from "@/src/components/layouts/header";
import { IngestionLimitCards } from "./IngestionLimitCards";
import { ProjectLimitsTable } from "./ProjectLimitsTable";
import { INGESTION_LIMITS_DOCS_URL } from "./ingestionLimitDisplay";

export function OrganizationLimitsView({
  organizationLimits,
  projectLimits,
  canEdit,
  canAddProjectLimit,
  onSet,
  onEdit,
  onDelete,
  onAddProjectLimit,
  onEditProjectLimit,
  onDeleteProjectLimit,
}: {
  organizationLimits: ComponentProps<typeof IngestionLimitCards>["limits"];
  projectLimits: ComponentProps<typeof ProjectLimitsTable>["limits"];
  canEdit: boolean;
  canAddProjectLimit: boolean;
  onAddProjectLimit: () => void;
  onEditProjectLimit: ComponentProps<typeof ProjectLimitsTable>["onEdit"];
  onDeleteProjectLimit: ComponentProps<typeof ProjectLimitsTable>["onDelete"];
} & Pick<
  ComponentProps<typeof IngestionLimitCards>,
  "onSet" | "onEdit" | "onDelete"
>) {
  return (
    <div className="flex flex-col gap-8">
      <section className="flex flex-col gap-4">
        <div>
          <Header title="Ingestion limits" />
          <p className="text-muted-foreground text-sm">
            Cap the billable units all projects can ingest together. Once a
            limit is reached, traces, observations, and scores sent to the API
            are rejected until the window resets.{" "}
            <InlineButton text="Learn more" href={INGESTION_LIMITS_DOCS_URL} />
          </p>
        </div>
        <IngestionLimitCards
          limits={organizationLimits}
          canEdit={canEdit}
          canDelete={() => canEdit}
          onSet={onSet}
          onEdit={onEdit}
          onDelete={onDelete}
        />
      </section>

      <section className="flex flex-col gap-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <Header title="Project limits" />
            <p className="text-muted-foreground text-sm">
              Cap individual projects. Organization limits still apply.
            </p>
          </div>
          {canAddProjectLimit ? (
            <Button
              variant="secondary"
              icon={Plus}
              text="Add project limit"
              onClick={onAddProjectLimit}
            />
          ) : null}
        </div>
        <ProjectLimitsTable
          limits={projectLimits}
          canEdit={canEdit}
          onEdit={onEditProjectLimit}
          onDelete={onDeleteProjectLimit}
        />
      </section>
    </div>
  );
}
