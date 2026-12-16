import { type ChangeEvent } from "react";
import { ArrowLeft } from "@langfuse/icons";

import { Banner } from "@/src/components/design-system/Banner/Banner";
import { Button } from "@/src/components/design-system/Button/Button";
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

export type McpServerJsonImportPanelProps = {
  value: string;
  error: string | null;
  onChange: (value: string) => void;
  onBack: () => void;
  onSubmit: () => void;
};

/** Right-pane view inside the MCP server template gallery for pasting client JSON configs. */
export function McpServerJsonImportPanel({
  value,
  error,
  onChange,
  onBack,
  onSubmit,
}: McpServerJsonImportPanelProps) {
  const handleChange = (event: ChangeEvent<HTMLTextAreaElement>) => {
    onChange(event.target.value);
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="-ml-2 self-start">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          icon={ArrowLeft}
          text="Back to templates"
          onClick={onBack}
        />
      </div>

      <div className="flex flex-col gap-1">
        <h4 className="text-foreground text-base font-bold">Import JSON</h4>
        <p className="text-muted-foreground text-sm">
          Accepts the <code className="font-mono text-xs">mcpServers</code>{" "}
          format used by Claude, Cursor and most clients. The first remote
          (Streamable HTTP) server is loaded into the form; a header becomes a
          shared credential.
        </p>
      </div>

      <div className="[&_textarea]:min-h-64 [&_textarea]:font-mono [&_textarea]:text-xs [&_textarea]:leading-relaxed">
        <Textarea
          aria-label="Server config JSON"
          value={value}
          onChange={handleChange}
          placeholder={SAMPLE_MCP_IMPORT_JSON}
        />
      </div>

      {error ? <Banner variant="error">{error}</Banner> : null}

      <div className="flex justify-end">
        <Button
          type="button"
          variant="primary"
          text="Load into form"
          disabled={value.trim().length === 0}
          onClick={onSubmit}
        />
      </div>
    </div>
  );
}
