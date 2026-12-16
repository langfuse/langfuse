import { useRef } from "react";
import { ArrowUpRight, Plug } from "@langfuse/icons";

import { SearchInput } from "@/src/components/design-system/fields/SearchInput/SearchInput";
import { SelectInput } from "@/src/components/design-system/fields/SelectInput/SelectInput";
import { GatewayTemplateCard } from "@/src/features/ai-gateway/components/GatewayTemplateCard/GatewayTemplateCard";
import {
  GATEWAY_MCP_SERVER_TEMPLATES,
  GATEWAY_MCP_SERVER_TEMPLATE_CATEGORIES,
  type GatewayMcpServerTemplate,
  type GatewayMcpServerTemplateCategory,
} from "@/src/features/ai-gateway/constants/gatewayMcpServerTemplates";
import { buildGatewayFeatureRequestUrl } from "@/src/features/ai-gateway/fns/buildGatewayFeatureRequestUrl";
import { cn } from "@/src/utils/tailwind";

import styles from "./GatewayMcpServerTemplateGallery.module.css";

const REQUEST_MCP_SERVER_URL = buildGatewayFeatureRequestUrl("mcp");

const RECOMMENDED_TEMPLATES = GATEWAY_MCP_SERVER_TEMPLATES.filter(
  (template) => template.recommended,
);

const SIDEBAR_ITEMS: readonly SidebarCategoryItem[] = [
  { key: "all", label: "All", count: GATEWAY_MCP_SERVER_TEMPLATES.length },
  ...GATEWAY_MCP_SERVER_TEMPLATE_CATEGORIES.map((category) => ({
    key: category.id,
    label: category.label,
    count: GATEWAY_MCP_SERVER_TEMPLATES.filter(
      (template) => template.category === category.id,
    ).length,
  })),
];

const MOBILE_CATEGORY_OPTIONS = SIDEBAR_ITEMS.map((item) => ({
  value: item.key,
  label: `${item.label} (${item.count})`,
}));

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
  tavily: styles.tavily,
  firecrawl: styles.firecrawl,
  apify: styles.apify,
};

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

/** Preconfigured remote MCP server template picker with a category rail, rendered inside `Dialog`. */
export function GatewayMcpServerTemplateGallery({
  activeTab,
  onActiveTabChange,
  search,
  onSearchChange,
  onSelectTemplate,
  onSelectCustom,
}: GatewayMcpServerTemplateGalleryProps) {
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const trimmedSearch = search.trim();
  const isSingleCategory = activeTab !== "all";
  const sections = buildVisibleSections(activeTab, trimmedSearch);
  const hasTemplates = sections.length > 0;
  const showStartFromScratch =
    !isSingleCategory && (trimmedSearch.length === 0 || !hasTemplates);

  const handleSearchChange = (nextSearch: string) => {
    if (nextSearch.trim().length > 0 && activeTab !== "all") {
      onActiveTabChange("all");
    }
    onSearchChange(nextSearch);
  };

  const handleSelectCategory = (key: GatewayMcpServerTemplateGalleryTab) => {
    if (search.length > 0) onSearchChange("");
    onActiveTabChange(key);
    scrollContainerRef.current?.scrollTo({ top: 0 });
  };

  const handleMobileCategoryChange = (value: string) => {
    const matched = SIDEBAR_ITEMS.find((item) => item.key === value);
    if (matched) handleSelectCategory(matched.key);
  };

  return (
    <>
      <p className="bg-modal text-muted-foreground relative -mt-3 shrink-0 border-b px-4 pb-3 text-sm">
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
      <div className="@container flex h-[70vh] min-h-0 flex-1 flex-col overflow-hidden">
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden @2xl:flex-row">
          <GallerySidebar
            activeTab={activeTab}
            search={search}
            onSearchChange={handleSearchChange}
            onSelectCategory={handleSelectCategory}
            onMobileCategoryChange={handleMobileCategoryChange}
          />
          <div className="bg-surface-sunken @container flex min-w-0 flex-1 flex-col overflow-hidden">
            <div
              ref={scrollContainerRef}
              className="min-h-0 flex-1 overflow-y-auto"
            >
              <div className="flex flex-col gap-10 p-5">
                {showStartFromScratch ? (
                  <StartFromScratchSection onSelectCustom={onSelectCustom} />
                ) : null}
                {hasTemplates ? (
                  sections.map((section) => (
                    <McpTemplateSection
                      key={section.key}
                      label={section.label}
                      templates={section.templates}
                      onSelectTemplate={onSelectTemplate}
                    />
                  ))
                ) : (
                  <div className="text-muted-foreground py-8 text-center text-sm">
                    No MCP server templates match your search.
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>
    </>
  );
}

type GallerySidebarProps = {
  activeTab: GatewayMcpServerTemplateGalleryTab;
  search: string;
  onSearchChange: (search: string) => void;
  onSelectCategory: (key: GatewayMcpServerTemplateGalleryTab) => void;
  onMobileCategoryChange: (value: string) => void;
};

function GallerySidebar({
  activeTab,
  search,
  onSearchChange,
  onSelectCategory,
  onMobileCategoryChange,
}: GallerySidebarProps) {
  const isSearching = search.trim().length > 0;

  return (
    <>
      <nav
        aria-label="MCP server categories"
        className="hidden w-56 shrink-0 flex-col gap-0.5 overflow-y-auto border-r p-4 @2xl:flex"
      >
        <div className="pb-2">
          <SearchInput
            value={search}
            onChange={onSearchChange}
            onSubmit={onSearchChange}
            placeholder="Search templates"
            aria-label="Search MCP server templates"
          />
        </div>
        {SIDEBAR_ITEMS.map((item) => (
          <SidebarCategoryButton
            key={item.key}
            item={item}
            isActive={!isSearching && activeTab === item.key}
            onSelect={onSelectCategory}
          />
        ))}
      </nav>
      <nav
        aria-label="MCP server categories"
        className="flex flex-col gap-2 border-b p-3 @2xl:hidden"
      >
        <SearchInput
          value={search}
          onChange={onSearchChange}
          onSubmit={onSearchChange}
          placeholder="Search templates"
          aria-label="Search MCP server templates"
        />
        <SelectInput<GatewayMcpServerTemplateGalleryTab | "">
          aria-label="Browse MCP server categories"
          placeholder="Browse categories"
          value={isSearching ? "" : activeTab}
          options={MOBILE_CATEGORY_OPTIONS}
          onValueChange={onMobileCategoryChange}
        />
      </nav>
    </>
  );
}

type SidebarCategoryButtonProps = {
  item: SidebarCategoryItem;
  isActive: boolean;
  onSelect: (key: GatewayMcpServerTemplateGalleryTab) => void;
};

function SidebarCategoryButton({
  item,
  isActive,
  onSelect,
}: SidebarCategoryButtonProps) {
  const handleClick = () => onSelect(item.key);

  return (
    <button
      type="button"
      onClick={handleClick}
      aria-current={isActive ? "page" : undefined}
      className={cn(
        "focus-visible:ring-ring flex h-8 w-full cursor-pointer items-center justify-between gap-3 rounded-md px-3 text-left text-sm transition-colors focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:outline-hidden",
        isActive
          ? "bg-sidebar-accent text-sidebar-accent-foreground"
          : "text-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground",
      )}
    >
      <span className="truncate" title={item.label}>
        {item.label}
      </span>
      <span className="text-muted-foreground shrink-0 font-mono text-xs tabular-nums">
        {item.count}
      </span>
    </button>
  );
}

type StartFromScratchSectionProps = {
  onSelectCustom: () => void;
};

function StartFromScratchSection({
  onSelectCustom,
}: StartFromScratchSectionProps) {
  return (
    <section className="flex flex-col gap-3">
      <h4 className="text-foreground text-base font-bold">
        Start from scratch
      </h4>
      <div className="grid grid-cols-1 gap-3 @2xl:grid-cols-3">
        <button
          type="button"
          onClick={onSelectCustom}
          className={cn(
            styles.startCard,
            "bg-popover focus-visible:ring-ring flex cursor-pointer items-center gap-3 rounded-lg border p-3 text-left transition-shadow focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:outline-hidden",
          )}
        >
          <span className="bg-light-violet text-dark-violet inline-flex size-10 shrink-0 items-center justify-center rounded-md">
            <Plug size="base" aria-hidden />
          </span>
          <span className="flex min-w-0 flex-col gap-0.5">
            <span className="text-foreground text-sm font-bold">
              Remote server
            </span>
            <span className="text-muted-foreground text-xs leading-snug">
              Enter URL and authentication yourself.
            </span>
          </span>
        </button>
      </div>
    </section>
  );
}

type McpTemplateSectionProps = {
  label: string;
  templates: readonly GatewayMcpServerTemplate[];
  onSelectTemplate: (template: GatewayMcpServerTemplate) => void;
};

function McpTemplateSection({
  label,
  templates,
  onSelectTemplate,
}: McpTemplateSectionProps) {
  return (
    <section className="flex flex-col gap-3">
      <h4 className="text-foreground text-base font-bold">{label}</h4>
      <div className="grid auto-rows-fr grid-cols-1 gap-3 sm:grid-cols-2 @2xl:grid-cols-3">
        {templates.map((template) => (
          <McpTemplateCard
            key={template.id}
            template={template}
            onSelect={onSelectTemplate}
          />
        ))}
      </div>
    </section>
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

function McpTemplateIcon({ template }: { template: GatewayMcpServerTemplate }) {
  const Icon = template.icon;

  return (
    <span className={ICON_COLOR_CLASSES[template.id]}>
      <Icon size="xl" aria-hidden />
    </span>
  );
}

function buildVisibleSections(
  activeTab: GatewayMcpServerTemplateGalleryTab,
  trimmedSearch: string,
): readonly TemplateGallerySection[] {
  if (trimmedSearch.length > 0) {
    const needle = trimmedSearch.toLowerCase();
    const matches = GATEWAY_MCP_SERVER_TEMPLATES.filter(
      (template) =>
        template.name.toLowerCase().includes(needle) ||
        template.description.toLowerCase().includes(needle) ||
        template.defaultName.toLowerCase().includes(needle),
    );
    if (matches.length === 0) return [];
    return [
      {
        key: "search-results",
        label: matches.length === 1 ? "1 result" : `${matches.length} results`,
        templates: matches,
      },
    ];
  }

  if (activeTab !== "all") {
    const category = GATEWAY_MCP_SERVER_TEMPLATE_CATEGORIES.find(
      (entry) => entry.id === activeTab,
    );
    if (!category) return [];
    const templates = GATEWAY_MCP_SERVER_TEMPLATES.filter(
      (template) => template.category === category.id,
    );
    return [{ key: category.id, label: category.label, templates }];
  }

  return [
    {
      key: "recommended",
      label: "Recommended templates",
      templates: RECOMMENDED_TEMPLATES,
    },
    ...GATEWAY_MCP_SERVER_TEMPLATE_CATEGORIES.map((category) => ({
      key: category.id,
      label: category.label,
      templates: GATEWAY_MCP_SERVER_TEMPLATES.filter(
        (template) => template.category === category.id,
      ),
    })),
  ];
}

type SidebarCategoryItem = {
  key: GatewayMcpServerTemplateGalleryTab;
  label: string;
  count: number;
};

type TemplateGallerySection = {
  key: string;
  label: string;
  templates: readonly GatewayMcpServerTemplate[];
};
