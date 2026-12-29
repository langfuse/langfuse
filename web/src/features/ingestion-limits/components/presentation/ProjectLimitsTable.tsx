import { Pencil, Trash2 } from "@langfuse/icons";
import { Card } from "@/src/components/design-system/Card/Card";
import { IconButton } from "@/src/components/design-system/IconButton/IconButton";
import { InlineButton } from "@/src/components/design-system/InlineButton/InlineButton";
import { InfoHint } from "@/src/components/design-system/InfoHint/InfoHint";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/src/components/ui/table";
import { IngestionLimitUsage } from "./IngestionLimitUsage";
import {
  formatResetTime,
  INTERVAL_LABELS,
  type ProjectIngestionLimitView,
} from "./ingestionLimitDisplay";

/** Limits of individual projects, as managed from organization settings. */
export function ProjectLimitsTable({
  limits,
  canEdit,
  onEdit,
  onDelete,
}: {
  limits: ProjectIngestionLimitView[];
  canEdit: boolean;
  onEdit: (limit: ProjectIngestionLimitView) => void;
  onDelete: (limit: ProjectIngestionLimitView) => void;
}) {
  if (limits.length === 0) {
    return (
      <Card>
        <p className="text-muted-foreground p-4 text-sm">
          No project limits set.
        </p>
      </Card>
    );
  }

  return (
    <Card>
      <div className="overflow-x-auto">
        <Table className="min-w-2xl">
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead className="px-3">Project</TableHead>
              <TableHead className="w-20 px-3">Window</TableHead>
              <TableHead className="w-52 px-3">Usage</TableHead>
              <TableHead className="w-30 px-3">Resets (UTC)</TableHead>
              <TableHead className="w-26 px-3">
                <span className="flex items-center gap-1">
                  Set by
                  <InfoHint
                    label="About who set a limit"
                    content="A limit can only be changed where it was set: here, or in the settings of the project."
                  />
                </span>
              </TableHead>
              {canEdit ? (
                <TableHead className="w-20 px-3">
                  <span className="sr-only">Actions</span>
                </TableHead>
              ) : null}
            </TableRow>
          </TableHeader>
          <TableBody>
            {limits.map((limit) => {
              return (
                <TableRow key={limit.id} className="hover:bg-transparent">
                  <TableCell className="px-3 py-3">
                    <span className="block truncate" title={limit.projectName}>
                      {limit.projectName}
                    </span>
                  </TableCell>
                  <TableCell className="px-3 py-3">
                    {INTERVAL_LABELS[limit.interval]}
                  </TableCell>
                  <TableCell className="px-3 py-3">
                    <IngestionLimitUsage limit={limit} />
                  </TableCell>
                  <TableCell className="text-muted-foreground px-3 py-3 whitespace-nowrap">
                    {formatResetTime(limit.resetsAtIso)}
                  </TableCell>
                  <TableCell className="px-3 py-3">
                    {limit.enforcedByOrg ? "Organization" : "Project"}
                  </TableCell>
                  {canEdit ? (
                    <TableCell className="px-3 py-3">
                      {limit.enforcedByOrg ? (
                        <div className="-mr-1.5 flex justify-end">
                          <IconButton
                            icon={Pencil}
                            label={`Edit ${limit.projectName} limit`}
                            onClick={() => onEdit(limit)}
                          />
                          <IconButton
                            icon={Trash2}
                            label={`Remove ${limit.projectName} limit`}
                            onClick={() => onDelete(limit)}
                          />
                        </div>
                      ) : (
                        <div className="flex h-7 items-center justify-end text-xs">
                          <InlineButton
                            text="Manage"
                            href={`/project/${limit.projectId}/settings`}
                          />
                        </div>
                      )}
                    </TableCell>
                  ) : null}
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </div>
    </Card>
  );
}
