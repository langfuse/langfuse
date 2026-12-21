import { useState } from "react";
import { fn } from "storybook/test";

import { withOpenOverlay } from "@/.storybook/decorators/withOpenOverlay";
import preview from "@/.storybook/preview";
import { Dialog } from "@/src/components/design-system/Dialog/Dialog";
import { GatewayMcpServerJsonImportDialog } from "./GatewayMcpServerJsonImportDialog";

const SAMPLE_IMPORT_JSON = `{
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

function StoryMcpServerJsonImportDialog({
  initialValue = "",
  initialError = null,
  onBack,
  onContinue,
}: {
  initialValue?: string;
  initialError?: string | null;
  onBack: () => void;
  onContinue: () => void;
}) {
  const [value, setValue] = useState(initialValue);
  const [error, setError] = useState<string | null>(initialError);

  const handleChange = (nextValue: string) => {
    setValue(nextValue);
    if (error !== null) setError(null);
  };

  return (
    <Dialog
      title="Import JSON"
      size="xl"
      noCapture
      back={{ onClick: onBack, label: "Back to MCP server templates" }}
      actions={[
        {
          label: "Continue",
          type: "button",
          disabled: value.trim().length === 0,
          onClick: onContinue,
        },
      ]}
    >
      <GatewayMcpServerJsonImportDialog
        value={value}
        error={error}
        onChange={handleChange}
      />
    </Dialog>
  );
}

const meta = preview.meta({
  decorators: [withOpenOverlay],
  component: StoryMcpServerJsonImportDialog,
  args: {
    onBack: fn(),
    onContinue: fn(),
  },
});

export const Empty = meta.story({});

export const Filled = meta.story({
  args: {
    initialValue: SAMPLE_IMPORT_JSON,
  },
});

export const WithError = meta.story({
  args: {
    initialValue:
      '{\n  "mcpServers": {\n    "filesystem": {\n      "command": "npx",\n      "args": ["-y", "@modelcontextprotocol/server-filesystem", "/tmp"]\n    }\n  }\n}',
    initialError:
      'Only remote Streamable HTTP servers can go through the gateway. "filesystem" runs a local command (stdio).',
  },
});
