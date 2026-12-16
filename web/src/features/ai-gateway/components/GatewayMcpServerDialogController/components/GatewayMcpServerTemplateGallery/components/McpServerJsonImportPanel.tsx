import { type ChangeEvent, useId } from "react";
import { ArrowLeft } from "@langfuse/icons";

import { Banner } from "@/src/components/design-system/Banner/Banner";
import { Button } from "@/src/components/design-system/Button/Button";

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
  const textareaId = useId();
  const errorId = useId();

  const handleChange = (event: ChangeEvent<HTMLTextAreaElement>) => {
    onChange(event.target.value);
  };

  return (
    <div className="flex flex-col gap-3">
      <button
        type="button"
        onClick={onBack}
        className="text-muted-foreground hover:text-foreground focus-visible:ring-ring inline-flex cursor-pointer items-center gap-1.5 self-start rounded-sm text-sm transition-colors focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:outline-hidden"
      >
        <ArrowLeft size="sm" aria-hidden />
        <span>Back to templates</span>
      </button>

      <div className="flex flex-col gap-1">
        <h4 className="text-foreground text-base font-bold">Import JSON</h4>
        <p className="text-muted-foreground text-sm">
          Accepts the <code className="font-mono text-xs">mcpServers</code>{" "}
          format used by Claude, Cursor and most clients. The first remote
          (Streamable HTTP) server is loaded into the form; a header becomes a
          shared credential.
        </p>
      </div>

      <label htmlFor={textareaId} className="sr-only">
        Server config JSON
      </label>
      <textarea
        id={textareaId}
        rows={14}
        value={value}
        onChange={handleChange}
        placeholder={SAMPLE_MCP_IMPORT_JSON}
        spellCheck={false}
        autoComplete="off"
        autoCorrect="off"
        autoCapitalize="off"
        aria-invalid={Boolean(error)}
        aria-describedby={error ? errorId : undefined}
        className="ph-no-capture border-input bg-background text-foreground placeholder:text-muted-foreground focus-visible:border-foreground/40 focus-visible:ring-foreground/10 w-full rounded-md border px-3 py-2.5 font-mono text-xs leading-relaxed focus-visible:ring-3 focus-visible:outline-hidden"
      />

      {error ? (
        <Banner variant="error">
          <span id={errorId}>{error}</span>
        </Banner>
      ) : null}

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
