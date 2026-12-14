import { Badge } from "@/src/components/design-system/Badge/Badge";
import { Dialog } from "@/src/components/design-system/Dialog/Dialog";
import { SkeletonText } from "@/src/components/design-system/SkeletonText/SkeletonText";
import { Table } from "@/src/components/design-system/table/Table";
import { createTableColumn } from "@/src/components/design-system/table/columns/utils/createTableColumn";
import { TableCardContainer } from "@/src/components/layouts/TableCardContainer";
import type { LangfuseColumnDef } from "@/src/components/table/types";
import type {
  GatewayMcpTool,
  GatewayMcpToolParameter,
} from "@/src/features/ai-gateway/types/gatewayMcpTool";

const PARAMETER_COLUMNS: LangfuseColumnDef<GatewayMcpToolParameter>[] = [
  createTableColumn<GatewayMcpToolParameter, string>({
    accessorFn: (row) => row.name,
    id: "parameter",
    header: "Parameter",
    size: 280,
    minSize: 160,
    enableResizing: false,
    loadingCell: <SkeletonText length={16} />,
    renderCell: (_name, { row }) => (
      <div className="flex min-w-0 flex-col py-1.5">
        <span className="text-foreground text-sm">{row.original.name}</span>
        {row.original.description ? (
          <p className="text-muted-foreground mt-0.5 text-xs whitespace-pre-line">
            {row.original.description}
          </p>
        ) : null}
      </div>
    ),
  }),
  createTableColumn<GatewayMcpToolParameter, string | null>({
    accessorFn: (row) => row.type,
    id: "type",
    header: "Type",
    size: 140,
    minSize: 100,
    enableResizing: false,
    loadingCell: <SkeletonText length={10} />,
    renderCell: (type) => (
      <span className="text-muted-foreground font-mono text-xs">
        {type ?? "any"}
      </span>
    ),
  }),
  createTableColumn<GatewayMcpToolParameter, boolean>({
    accessorFn: (row) => row.required,
    id: "required",
    header: "",
    size: 96,
    minSize: 80,
    enableResizing: false,
    headerClassName: "text-right",
    cellClassName: "text-right",
    loadingCell: <SkeletonText length={8} />,
    renderCell: (_required, { row }) =>
      row.original.required ? (
        <div className="ml-auto">
          <Badge color="filled" size="sm" text="required" />
        </div>
      ) : null,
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
