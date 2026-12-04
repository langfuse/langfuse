import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/src/components/ui/table";

export function EvidenceTable({
  columns,
  rows,
}: {
  columns: string[];
  rows: { id: string; cells: (string | number)[] }[];
}) {
  return (
    <div className="ph-no-capture bg-background min-w-0 overflow-x-auto rounded-lg border">
      <Table className="table-auto text-left">
        <TableHeader>
          <TableRow>
            {columns.map((column, index) => (
              <TableHead scope="col" className="px-4 text-xs" key={index}>
                {column}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map(({ id, cells }) => (
            <TableRow key={id}>
              {cells.map((cell, index) => (
                <TableCell density="comfortable" className="px-4" key={index}>
                  {cell}
                </TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {rows.length === 0 && (
        <p className="text-muted-foreground border-t p-4 text-center text-sm">
          No observations found.
        </p>
      )}
    </div>
  );
}
