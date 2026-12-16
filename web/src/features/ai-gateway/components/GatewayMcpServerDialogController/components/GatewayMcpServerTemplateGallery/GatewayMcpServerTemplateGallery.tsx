import { useRef } from "react";
import { Braces, Plug, type IconComponent } from "@langfuse/icons";

import { SearchInput } from "@/src/components/design-system/fields/SearchInput/SearchInput";
import { SelectInput } from "@/src/components/design-system/fields/SelectInput/SelectInput";
import { GatewayDialogDescription } from "@/src/features/ai-gateway/components/GatewayDialogDescription/GatewayDialogDescription";
import { McpServerJsonImportPanel } from "@/src/features/ai-gateway/components/GatewayMcpServerDialogController/components/GatewayMcpServerTemplateGallery/components/McpServerJsonImportPanel";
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

/**
 * Brand tints for single-color Simple Icons marks. Static SVGs carry their own
 * fills, and officially monochrome brands (github, notion, vercel, square, wix)
 * intentionally inherit `currentColor` for light/dark theme contrast.
 */
const ICON_COLOR_CLASSES: Partial<Record<string, string>> = {
  linear: styles.linear,
  slack: styles.slack,
  sentry: styles.sentry,
  stripe: styles.stripe,
  cloudflare: styles.cloudflare,
  clerk: styles.clerk,
  prisma: styles.prisma,
  hubspot: styles.hubspot,
  asana: styles.asana,
  paypal: styles.paypal,
  intercom: styles.intercom,
  box: styles.box,
  netlify: styles.netlify,
  upstash: styles.upstash,
};

/** Horizontal marks whose ~2:1 aspect ratio needs a wider box to match square icons' visual weight. */
const WIDE_ICON_IDS = new Set([
  "langfuse",
  "langfuse-docs",
  "cloudflare",
  "posthog",
  "semgrep",
  "monday",
  "box",
  "wix",
]);

const START_OPTION_TONE_CLASSES: Record<StartOptionTone, string> = {
  violet: "bg-light-violet text-dark-violet",
  yellow: "bg-light-yellow text-dark-yellow",
};

export type GatewayMcpServerTemplateGalleryTab =
  | "all"
  | GatewayMcpServerTemplateCategory;

export type GatewayMcpServerTemplateGalleryProps = {
  activeTab: GatewayMcpServerTemplateGalleryTab;
  onActiveTabChange: (tab: GatewayMcpServerTemplateGalleryTab) => void;
  search: string;
  onSearchChange: (search: string) => void;
  isImportingJson: boolean;
  importJson: string;
  importError: string | null;
  onImportJsonChange: (value: string) => void;
  onOpenImportJson: () => void;
  onCloseImportJson: () => void;
  onSubmitImportJson: () => void;
  onSelectTemplate: (template: GatewayMcpServerTemplate) => void;
  onSelectCustom: () => void;
};

/** Preconfigured remote MCP server template picker with a category rail, rendered inside `Dialog`. */
export function GatewayMcpServerTemplateGallery({
  activeTab,
  onActiveTabChange,
  search,
  onSearchChange,
  isImportingJson,
  importJson,
  importError,
  onImportJsonChange,
  onOpenImportJson,
  onCloseImportJson,
  onSubmitImportJson,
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
    if (isImportingJson) onCloseImportJson();
    if (nextSearch.trim().length > 0 && activeTab !== "all") {
      onActiveTabChange("all");
    }
    onSearchChange(nextSearch);
  };

  const handleSelectCategory = (key: GatewayMcpServerTemplateGalleryTab) => {
    if (isImportingJson) onCloseImportJson();
    if (search.length > 0) onSearchChange("");
    onActiveTabChange(key);
    scrollContainerRef.current?.scrollTo({ top: 0 });
  };

  const handleMobileCategoryChange = (value: string) => {
    const matched = SIDEBAR_ITEMS.find((item) => item.key === value);
    if (matched) handleSelectCategory(matched.key);
  };

  const handleOpenImportJson = () => {
    onOpenImportJson();
    scrollContainerRef.current?.scrollTo({ top: 0 });
  };

  return (
    <>
      <GatewayDialogDescription
        text="Pick a template or start from scratch, or"
        link={{ label: "request a new one", href: REQUEST_MCP_SERVER_URL }}
        bordered
      />
      <div className="@container flex h-[70vh] min-h-0 flex-1 flex-col overflow-hidden">
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden @2xl:flex-row">
          <GallerySidebar
            activeTab={activeTab}
            search={search}
            isImportingJson={isImportingJson}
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
                {isImportingJson ? (
                  <McpServerJsonImportPanel
                    value={importJson}
                    error={importError}
                    onChange={onImportJsonChange}
                    onBack={onCloseImportJson}
                    onSubmit={onSubmitImportJson}
                  />
                ) : (
                  <GalleryBrowseContent
                    showStartFromScratch={showStartFromScratch}
                    sections={sections}
                    onSelectCustom={onSelectCustom}
                    onSelectImportJson={handleOpenImportJson}
                    onSelectTemplate={onSelectTemplate}
                  />
                )}
              </div>
            </div>
          </div>
        </div>
      </div>
    </>
  );
}

type GalleryBrowseContentProps = {
  showStartFromScratch: boolean;
  sections: readonly TemplateGallerySection[];
  onSelectCustom: () => void;
  onSelectImportJson: () => void;
  onSelectTemplate: (template: GatewayMcpServerTemplate) => void;
};

function GalleryBrowseContent({
  showStartFromScratch,
  sections,
  onSelectCustom,
  onSelectImportJson,
  onSelectTemplate,
}: GalleryBrowseContentProps) {
  return (
    <>
      {showStartFromScratch ? (
        <StartFromScratchSection
          onSelectCustom={onSelectCustom}
          onSelectImportJson={onSelectImportJson}
        />
      ) : null}
      {sections.length > 0 ? (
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
    </>
  );
}

type GallerySidebarProps = {
  activeTab: GatewayMcpServerTemplateGalleryTab;
  search: string;
  isImportingJson: boolean;
  onSearchChange: (search: string) => void;
  onSelectCategory: (key: GatewayMcpServerTemplateGalleryTab) => void;
  onMobileCategoryChange: (value: string) => void;
};

function GallerySidebar({
  activeTab,
  search,
  isImportingJson,
  onSearchChange,
  onSelectCategory,
  onMobileCategoryChange,
}: GallerySidebarProps) {
  const isSearching = search.trim().length > 0;
  const hasActiveCategory = !isSearching && !isImportingJson;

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
            isActive={hasActiveCategory && activeTab === item.key}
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
          value={hasActiveCategory ? activeTab : ""}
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
  onSelectImportJson: () => void;
};

function StartFromScratchSection({
  onSelectCustom,
  onSelectImportJson,
}: StartFromScratchSectionProps) {
  return (
    <section className="flex flex-col gap-3">
      <h4 className="text-foreground text-base font-bold">
        Start from scratch
      </h4>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 @2xl:grid-cols-3">
        <StartOptionCard
          icon={Plug}
          tone="violet"
          title="Remote server"
          description="Enter URL and authentication yourself."
          onClick={onSelectCustom}
        />
        <StartOptionCard
          icon={Braces}
          tone="yellow"
          title="Import JSON"
          description="Paste an mcpServers config from any client."
          onClick={onSelectImportJson}
        />
      </div>
    </section>
  );
}

type StartOptionTone = "violet" | "yellow";

type StartOptionCardProps = {
  icon: IconComponent;
  tone: StartOptionTone;
  title: string;
  description: string;
  onClick: () => void;
};

function StartOptionCard({
  icon: Icon,
  tone,
  title,
  description,
  onClick,
}: StartOptionCardProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        styles.startCard,
        "bg-popover focus-visible:ring-ring flex cursor-pointer items-center gap-3 rounded-lg border p-3 text-left transition-shadow focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:outline-hidden",
      )}
    >
      <span
        className={cn(
          START_OPTION_TONE_CLASSES[tone],
          "inline-flex size-10 shrink-0 items-center justify-center rounded-md",
        )}
      >
        <Icon size="base" aria-hidden />
      </span>
      <span className="flex min-w-0 flex-col gap-0.5">
        <span className="text-foreground text-sm font-bold">{title}</span>
        <span className="text-muted-foreground text-xs leading-snug">
          {description}
        </span>
      </span>
    </button>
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
  const scale = WIDE_ICON_IDS.has(template.id) ? "wide" : "default";

  return (
    <GatewayTemplateCard
      name={template.name}
      description={template.description}
      previewHue="neutral"
      preview={
        template.logo.kind === "image"
          ? {
              kind: "image",
              src: template.logo.src,
              darkSrc: template.logo.darkSrc,
              scale,
            }
          : {
              kind: "icon",
              icon: template.logo.icon,
              colorClassName: ICON_COLOR_CLASSES[template.id],
              scale,
            }
      }
      onSelect={handleSelect}
    />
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
