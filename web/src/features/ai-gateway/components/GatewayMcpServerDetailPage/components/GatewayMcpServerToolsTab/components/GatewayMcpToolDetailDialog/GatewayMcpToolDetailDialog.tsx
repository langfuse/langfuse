import { Dialog } from "@/src/components/design-system/Dialog/Dialog";
import { Table } from "@/src/components/design-system/table/Table";
import { createBadgeTableColumn } from "@/src/components/design-system/table/columns/createBadgeTableColumn";
import { createTextTableColumn } from "@/src/components/design-system/table/columns/createTextTableColumn";
import { TableCardContainer } from "@/src/components/layouts/TableCardContainer";
import type { LangfuseColumnDef } from "@/src/components/table/types";
import type {
  GatewayMcpTool,
  GatewayMcpToolParameter,
} from "@/src/features/ai-gateway/types/gatewayMcpTool";

const PARAMETER_COLUMNS: LangfuseColumnDef<GatewayMcpToolParameter>[] = [
  createTextTableColumn<GatewayMcpToolParameter>({
    accessorFn: (row) => row.name,
    id: "parameter",
    header: "Parameter",
    size: 280,
    minSize: 160,
    enableResizing: false,
    tooltip: ({ row }) => row.original.description ?? undefined,
  }),
  createTextTableColumn<GatewayMcpToolParameter>({
    accessorFn: (row) => row.type ?? "any",
    id: "type",
    header: "Type",
    size: 140,
    minSize: 100,
    enableResizing: false,
  }),
  createBadgeTableColumn<GatewayMcpToolParameter>({
    accessorFn: (row) => (row.required ? "required" : ""),
    id: "required",
    header: "",
    size: 96,
    minSize: 80,
    range: "neutral",
    enableResizing: false,
  }),
];

export type GatewayMcpToolDetailDialogProps = {
  tool: GatewayMcpTool;
};

export function GatewayMcpToolDetailDialog({
  tool,
}: GatewayMcpToolDetailDialogProps) {
  const description =
    tool.description && tool.description.trim().length > 0
      ? tool.description
      : null;

  return (
    <Dialog title={tool.name} size="md" closeOnInteractionOutside noCapture>
      <Dialog.Body>
        {description ? (
          <p className="text-foreground text-sm leading-relaxed whitespace-pre-line">
            {description}
          </p>
        ) : null}

        <div className="flex flex-col gap-2">
          <h3 className="text-foreground text-sm font-bold">Input</h3>
          <TableCardContainer>
            <Table
              tableName="gateway-mcp-tool-parameters"
              columns={PARAMETER_COLUMNS}
              data={{ status: "success", data: tool.parameters }}
              noResultsMessage="No parameters"
            />
          </TableCardContainer>
        </div>
      </Dialog.Body>
    </Dialog>
  );
}
