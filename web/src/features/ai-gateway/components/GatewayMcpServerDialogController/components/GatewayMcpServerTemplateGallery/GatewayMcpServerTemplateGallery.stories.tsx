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

function StoryMcpServerTemplateGallery({
  initialTab = "all",
  initialSearch = "",
  onSelectTemplate,
  onSelectCustom,
  onSelectImportJson,
}: {
  initialTab?: GatewayMcpServerTemplateGalleryTab;
  initialSearch?: string;
  onSelectTemplate: (template: GatewayMcpServerTemplate) => void;
  onSelectCustom: () => void;
  onSelectImportJson: () => void;
}) {
  const [activeTab, setActiveTab] =
    useState<GatewayMcpServerTemplateGalleryTab>(initialTab);
  const [search, setSearch] = useState(initialSearch);

  return (
    <Dialog title="Add MCP server" size="xl" closeOnInteractionOutside>
      <GatewayMcpServerTemplateGallery
        activeTab={activeTab}
        onActiveTabChange={setActiveTab}
        search={search}
        onSearchChange={setSearch}
        onSelectTemplate={onSelectTemplate}
        onSelectCustom={onSelectCustom}
        onSelectImportJson={onSelectImportJson}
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
    onSelectImportJson: fn(),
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
