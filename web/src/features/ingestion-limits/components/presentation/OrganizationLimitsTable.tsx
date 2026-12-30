import { Card } from "@/src/components/design-system/Card/Card";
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
  type IngestionLimitView,
} from "./ingestionLimitDisplay";

/** Read-only view of the organization limits that also apply to a project. */
export function OrganizationLimitsTable({
  limits,
}: {
  limits: IngestionLimitView[];
}) {
  return (
    <Card>
      <div className="overflow-x-auto">
        <Table className="min-w-lg">
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead className="px-3">Window</TableHead>
              <TableHead className="w-60 px-3">Usage</TableHead>
              <TableHead className="w-30 px-3">Resets (UTC)</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {limits.map((limit) => {
              return (
                <TableRow key={limit.id} className="hover:bg-transparent">
                  <TableCell className="px-3 py-3">
                    {INTERVAL_LABELS[limit.interval]}
                  </TableCell>
                  <TableCell className="px-3 py-3">
                    <IngestionLimitUsage limit={limit} />
                  </TableCell>
                  <TableCell className="text-muted-foreground px-3 py-3 whitespace-nowrap">
                    {formatResetTime(limit.resetsAtIso)}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </div>
    </Card>
  );
}
