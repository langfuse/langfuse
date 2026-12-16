import { ArrowUpRight, Plus } from "@langfuse/icons";

import { Button } from "@/src/components/design-system/Button/Button";
import { Dialog } from "@/src/components/design-system/Dialog/Dialog";
import { Tabs } from "@/src/components/design-system/Tabs/Tabs";
import { SearchInput } from "@/src/components/design-system/fields/SearchInput/SearchInput";
import { GatewayTemplateCard } from "@/src/features/ai-gateway/components/GatewayTemplateCard/GatewayTemplateCard";
import {
  GATEWAY_MCP_SERVER_TEMPLATES,
  GATEWAY_MCP_SERVER_TEMPLATE_CATEGORIES,
  type GatewayMcpServerTemplate,
  type GatewayMcpServerTemplateCategory,
} from "@/src/features/ai-gateway/constants/gatewayMcpServerTemplates";
import { buildGatewayFeatureRequestUrl } from "@/src/features/ai-gateway/fns/buildGatewayFeatureRequestUrl";

import styles from "./GatewayMcpServerTemplateGallery.module.css";

const REQUEST_MCP_SERVER_URL = buildGatewayFeatureRequestUrl("mcp");

const ICON_COLOR_CLASSES: Partial<Record<string, string>> = {
  linear: styles.linear,
  atlassian: styles.atlassian,
  sentry: styles.sentry,
  posthog: styles.posthog,
  stripe: styles.stripe,
  cloudflare: styles.cloudflare,
  supabase: styles.supabase,
  neon: styles.neon,
  clerk: styles.clerk,
  prisma: styles.prisma,
  semgrep: styles.semgrep,
  hubspot: styles.hubspot,
  asana: styles.asana,
  paypal: styles.paypal,
  intercom: styles.intercom,
  pylon: styles.pylon,
  miro: styles.miro,
  monday: styles.monday,
  box: styles.box,
  square: styles.square,
  wix: styles.wix,
  netlify: styles.netlify,
  upstash: styles.upstash,
  context7: styles.context7,
  deepwiki: styles.deepwiki,
  huggingface: styles.huggingface,
  tavily: styles.tavily,
  firecrawl: styles.firecrawl,
  apify: styles.apify,
};

const ALL_TABS: readonly GatewayMcpServerTemplateGalleryTab[] = [
  "all",
  ...GATEWAY_MCP_SERVER_TEMPLATE_CATEGORIES.map((category) => category.id),
];

const VALID_TABS = new Set<string>(ALL_TABS);

const CATEGORY_COUNTS: Record<GatewayMcpServerTemplateCategory, number> = {
  developer: countByCategory("developer"),
  cloud: countByCategory("cloud"),
  observability: countByCategory("observability"),
  productivity: countByCategory("productivity"),
  business: countByCategory("business"),
};

/** Six cards (two rows on desktop) keep modal height stable when filtering or switching tabs. */
const SIZING_TEMPLATES = GATEWAY_MCP_SERVER_TEMPLATES.slice(0, 6);

export type GatewayMcpServerTemplateGalleryTab =
  | "all"
  | GatewayMcpServerTemplateCategory;

export type GatewayMcpServerTemplateGalleryProps = {
  activeTab: GatewayMcpServerTemplateGalleryTab;
  onActiveTabChange: (tab: GatewayMcpServerTemplateGalleryTab) => void;
  search: string;
  onSearchChange: (search: string) => void;
  onSelectTemplate: (template: GatewayMcpServerTemplate) => void;
  onSelectCustom: () => void;
};

/** Preconfigured remote MCP server template picker rendered inside `Dialog`. */
export function GatewayMcpServerTemplateGallery({
  activeTab,
  onActiveTabChange,
  search,
  onSearchChange,
  onSelectTemplate,
  onSelectCustom,
}: GatewayMcpServerTemplateGalleryProps) {
  const handleTabChange = (nextValue: string) => {
    if (VALID_TABS.has(nextValue)) {
      onActiveTabChange(nextValue as GatewayMcpServerTemplateGalleryTab);
    }
  };

  const visibleTemplates = filterTemplates(activeTab, search);

  return (
    <>
      <p className="bg-modal text-muted-foreground relative -mt-3 shrink-0 px-4 pb-3 text-sm">
        Pick a template or start from scratch, or{" "}
        <a
          href={REQUEST_MCP_SERVER_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="text-foreground hover:text-foreground/80 focus-visible:ring-ring inline-flex items-center gap-0.5 rounded-sm whitespace-nowrap transition-colors focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:outline-hidden"
        >
          <span className="underline underline-offset-2">
            request a new one
          </span>
          <ArrowUpRight size="sm" aria-hidden />
        </a>
      </p>
      <Tabs value={activeTab} onValueChange={handleTabChange} layout="fill">
        <Tabs.List variant="underline" aria-label="MCP server categories">
          <Tabs.Trigger
            value="all"
            label="All"
            count={GATEWAY_MCP_SERVER_TEMPLATES.length}
          />
          {GATEWAY_MCP_SERVER_TEMPLATE_CATEGORIES.map((category) => (
            <Tabs.Trigger
              key={category.id}
              value={category.id}
              label={category.label}
              count={CATEGORY_COUNTS[category.id]}
            />
          ))}
        </Tabs.List>
        <div className="bg-modal flex shrink-0 flex-col gap-3 border-b px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0 flex-1 sm:max-w-xs">
            <SearchInput
              value={search}
              onChange={onSearchChange}
              onSubmit={onSearchChange}
              placeholder="Search templates"
              aria-label="Search MCP server templates"
            />
          </div>
          <Button
            variant="outline"
            icon={Plus}
            text="Custom server"
            onClick={onSelectCustom}
          />
        </div>
        <Dialog.Body>
          <div className="grid">
            <div
              aria-hidden="true"
              className="pointer-events-none invisible col-start-1 row-start-1 grid auto-rows-fr grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3"
            >
              {SIZING_TEMPLATES.map((template) => (
                <McpTemplateSizerCard key={template.id} template={template} />
              ))}
            </div>
            <div className="col-start-1 row-start-1">
              {ALL_TABS.map((tab) => (
                <Tabs.Content key={tab} value={tab}>
                  <McpTemplateGrid
                    templates={tab === activeTab ? visibleTemplates : []}
                    onSelectTemplate={onSelectTemplate}
                  />
                </Tabs.Content>
              ))}
            </div>
          </div>
        </Dialog.Body>
      </Tabs>
    </>
  );
}

type McpTemplateGridProps = {
  templates: readonly GatewayMcpServerTemplate[];
  onSelectTemplate: (template: GatewayMcpServerTemplate) => void;
};

function McpTemplateGrid({
  templates,
  onSelectTemplate,
}: McpTemplateGridProps) {
  if (templates.length === 0) {
    return (
      <div className="text-muted-foreground flex flex-col items-center gap-2 py-12 text-center text-sm">
        <p>No MCP server templates match your search.</p>
      </div>
    );
  }

  return (
    <div className="grid auto-rows-fr grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {templates.map((template) => (
        <McpTemplateCard
          key={template.id}
          template={template}
          onSelect={onSelectTemplate}
        />
      ))}
    </div>
  );
}

type McpTemplateCardProps = {
  template: GatewayMcpServerTemplate;
  onSelect: (template: GatewayMcpServerTemplate) => void;
};

function McpTemplateCard({ template, onSelect }: McpTemplateCardProps) {
  const handleSelect = () => onSelect(template);

  return (
    <GatewayTemplateCard
      name={template.name}
      description={template.description}
      previewHue="neutral"
      preview={<McpTemplateIcon template={template} />}
      onSelect={handleSelect}
    />
  );
}

function McpTemplateSizerCard({
  template,
}: {
  template: GatewayMcpServerTemplate;
}) {
  return (
    <GatewayTemplateCard
      name={template.name}
      description={template.description}
      previewHue="neutral"
      preview={<McpTemplateIcon template={template} />}
    />
  );
}

function McpTemplateIcon({ template }: { template: GatewayMcpServerTemplate }) {
  const Icon = template.icon;

  return (
    <span className={ICON_COLOR_CLASSES[template.id]}>
      <Icon size="xl" aria-hidden />
    </span>
  );
}

function countByCategory(category: GatewayMcpServerTemplateCategory): number {
  return GATEWAY_MCP_SERVER_TEMPLATES.filter(
    (template) => template.category === category,
  ).length;
}

function filterTemplates(
  activeTab: GatewayMcpServerTemplateGalleryTab,
  search: string,
): readonly GatewayMcpServerTemplate[] {
  const needle = search.trim().toLowerCase();
  return GATEWAY_MCP_SERVER_TEMPLATES.filter((template) => {
    if (activeTab !== "all" && template.category !== activeTab) {
      return false;
    }
    if (needle.length === 0) return true;
    return (
      template.name.toLowerCase().includes(needle) ||
      template.description.toLowerCase().includes(needle) ||
      template.defaultName.toLowerCase().includes(needle)
    );
  });
}
