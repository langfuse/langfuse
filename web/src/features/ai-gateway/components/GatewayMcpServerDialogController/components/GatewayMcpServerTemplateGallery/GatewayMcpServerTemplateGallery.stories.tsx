import { useState } from "react";
import { fn } from "storybook/test";

import { withOpenOverlay } from "@/.storybook/decorators/withOpenOverlay";
import preview from "@/.storybook/preview";
import { Dialog } from "@/src/components/design-system/Dialog/Dialog";
import type { GatewayMcpServerTemplate } from "@/src/features/ai-gateway/constants/gatewayMcpServerTemplates";
import {
  GatewayMcpServerTemplateGallery,
  type GatewayMcpServerTemplateGalleryTab,
} from "./GatewayMcpServerTemplateGallery";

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

function StoryMcpServerTemplateGallery({
  initialTab = "all",
  initialSearch = "",
  initialImportingJson = false,
  initialImportJson = "",
  initialImportError = null,
  onSelectTemplate,
  onSelectCustom,
  onSubmitImportJson,
}: {
  initialTab?: GatewayMcpServerTemplateGalleryTab;
  initialSearch?: string;
  initialImportingJson?: boolean;
  initialImportJson?: string;
  initialImportError?: string | null;
  onSelectTemplate: (template: GatewayMcpServerTemplate) => void;
  onSelectCustom: () => void;
  onSubmitImportJson: () => void;
}) {
  const [activeTab, setActiveTab] =
    useState<GatewayMcpServerTemplateGalleryTab>(initialTab);
  const [search, setSearch] = useState(initialSearch);
  const [isImportingJson, setIsImportingJson] = useState(initialImportingJson);
  const [importJson, setImportJson] = useState(initialImportJson);
  const [importError, setImportError] = useState<string | null>(
    initialImportError,
  );

  const handleImportJsonChange = (nextValue: string) => {
    setImportJson(nextValue);
    if (importError !== null) setImportError(null);
  };

  const handleOpenImportJson = () => {
    setImportError(null);
    setIsImportingJson(true);
  };

  const handleCloseImportJson = () => {
    setImportError(null);
    setIsImportingJson(false);
  };

  return (
    <Dialog title="Add MCP server" size="xl" closeOnInteractionOutside>
      <GatewayMcpServerTemplateGallery
        activeTab={activeTab}
        onActiveTabChange={setActiveTab}
        search={search}
        onSearchChange={setSearch}
        isImportingJson={isImportingJson}
        importJson={importJson}
        importError={importError}
        onImportJsonChange={handleImportJsonChange}
        onOpenImportJson={handleOpenImportJson}
        onCloseImportJson={handleCloseImportJson}
        onSubmitImportJson={onSubmitImportJson}
        onSelectTemplate={onSelectTemplate}
        onSelectCustom={onSelectCustom}
      />
    </Dialog>
  );
}

const meta = preview.meta({
  decorators: [withOpenOverlay],
  component: StoryMcpServerTemplateGallery,
  args: {
    onSelectTemplate: fn(),
    onSelectCustom: fn(),
    onSubmitImportJson: fn(),
  },
});

export const Default = meta.story({});

export const CloudAndData = meta.story({
  args: {
    initialTab: "cloud",
  },
});

export const Productivity = meta.story({
  args: {
    initialTab: "productivity",
  },
});

export const FilteredBySearch = meta.story({
  args: {
    initialSearch: "postgres",
  },
});

export const NoMatches = meta.story({
  args: {
    initialSearch: "nonexistent-server",
  },
});

export const ImportJsonEmpty = meta.story({
  args: {
    initialImportingJson: true,
  },
});

export const ImportJsonFilled = meta.story({
  args: {
    initialImportingJson: true,
    initialImportJson: SAMPLE_IMPORT_JSON,
  },
});

export const ImportJsonError = meta.story({
  args: {
    initialImportingJson: true,
    initialImportJson:
      '{\n  "mcpServers": {\n    "filesystem": {\n      "command": "npx",\n      "args": ["-y", "@modelcontextprotocol/server-filesystem", "/tmp"]\n    }\n  }\n}',
    initialImportError:
      'Only remote Streamable HTTP servers can go through the gateway. "filesystem" runs a local command (stdio).',
  },
});
