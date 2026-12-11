import { Badge } from "@/src/components/design-system/Badge/Badge";
import { Dialog } from "@/src/components/design-system/Dialog/Dialog";
import type { GatewayMcpTool } from "@/src/features/ai-gateway/types/gatewayMcpTool";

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
          {tool.parameters.length === 0 ? (
            <div className="text-muted-foreground rounded-lg border px-4 py-6 text-center text-sm">
              No parameters
            </div>
          ) : (
            <div className="overflow-hidden rounded-lg border">
              <table className="w-full border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b">
                    <th className="text-muted-foreground px-4 py-2.5 text-xs font-normal">
                      Parameter
                    </th>
                    <th className="text-muted-foreground px-4 py-2.5 text-xs font-normal">
                      Type
                    </th>
                    <th className="px-4 py-2.5" aria-label="Required" />
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {tool.parameters.map((parameter) => (
                    <tr key={parameter.name}>
                      <td className="px-4 py-2.5 align-top">
                        <span className="text-foreground text-sm">
                          {parameter.name}
                        </span>
                        {parameter.description ? (
                          <p className="text-muted-foreground mt-0.5 text-xs whitespace-pre-line">
                            {parameter.description}
                          </p>
                        ) : null}
                      </td>
                      <td className="px-4 py-2.5 align-top">
                        <span className="text-muted-foreground font-mono text-xs">
                          {parameter.type ?? "any"}
                        </span>
                      </td>
                      <td className="px-4 py-2.5 text-right align-top">
                        {parameter.required ? (
                          <Badge color="filled" size="sm" text="required" />
                        ) : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </Dialog.Body>
    </Dialog>
  );
}
