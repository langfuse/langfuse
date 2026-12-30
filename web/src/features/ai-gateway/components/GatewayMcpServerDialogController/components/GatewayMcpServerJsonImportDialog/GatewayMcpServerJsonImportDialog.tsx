import { type ChangeEvent } from "react";

import { Banner } from "@/src/components/design-system/Banner/Banner";
import { Dialog } from "@/src/components/design-system/Dialog/Dialog";
import { Textarea } from "@/src/components/design-system/fields/Textarea/Textarea";

const SAMPLE_MCP_IMPORT_JSON = `{
  "mcpServers": {
    "grafana": {
      "type": "http",
      "url": "https://grafana-mcp.internal.example.com/mcp",
      "headers": {
        "Authorization": "Bearer glsa_xxxxxxxxxxxxxxxx"
      }
    }
  }
}`;

export type GatewayMcpServerJsonImportDialogProps = {
  value: string;
  error: string | null;
  onChange: (value: string) => void;
};

/** JSON paste body rendered inside a parent `Dialog` that owns the header and footer actions. */
export function GatewayMcpServerJsonImportDialog({
  value,
  error,
  onChange,
}: GatewayMcpServerJsonImportDialogProps) {
  const handleChange = (event: ChangeEvent<HTMLTextAreaElement>) => {
    onChange(event.target.value);
  };

  return (
    <Dialog.Body separators="both">
      <p className="text-muted-foreground text-sm">
        Accepts the <code className="font-mono text-xs">mcpServers</code> format
        used by Claude, Cursor and most clients. The first remote server is
        loaded into the form, and a header becomes a shared API key.
      </p>

      <div className="[&_textarea]:min-h-72 [&_textarea]:font-mono [&_textarea]:text-xs [&_textarea]:leading-relaxed">
        <Textarea
          aria-label="Server config JSON"
          value={value}
          onChange={handleChange}
          placeholder={SAMPLE_MCP_IMPORT_JSON}
        />
      </div>

      {error ? <Banner variant="error">{error}</Banner> : null}
    </Dialog.Body>
  );
}
