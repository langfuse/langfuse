import { useState, type ComponentProps, type ReactNode } from "react";
import { useMediaQuery } from "react-responsive";
import { formatCompactRelativeTime } from "@/src/fns/formatting/formatCompactRelativeTime";
import {
  estimatedTopicCostDescription,
  estimatedTopicCostLabel,
} from "./topic-run-labels";
import {
  CalendarRange,
  Camera,
  Check,
  EllipsisVertical,
  History,
  Layers,
  Pencil,
  Plus,
  Radio,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  type IconComponent,
} from "@langfuse/icons";
import { Banner } from "@/src/components/design-system/Banner/Banner";
import { Badge } from "@/src/components/design-system/Badge/Badge";
import { DropdownMenu } from "@/src/components/design-system/DropdownMenu/DropdownMenu";
import { IconButton } from "@/src/components/design-system/IconButton/IconButton";
import { Tooltip } from "@/src/components/design-system/Tooltip/Tooltip";
import { DropdownIndicator } from "@/src/components/design-system/DropdownIndicator/DropdownIndicator";
import { FloatingController } from "@/src/components/design-system/FloatingController/FloatingController";
import { PopoverLayerProvider } from "@/src/context/LayerContext/PopoverLayerProvider.pure";
import { cn } from "@/src/utils/tailwind";
import { TopicFilterChip } from "./TopicFilterChip";
import { treemapSwatchColor } from "./topic-map-colors";
import { TOPIC_SETUP_BACKFILL_LIMIT } from "./topic-setup-flow";
import {
  filterCountLabel,
  samplingLabel,
  topicDayLabel,
  topicFilterParts,
  topicRuleFreshnessDetail,
  topicWindowLabel,
  type TopicAnalysisMap,
  type TopicDeleteTarget,
  type TopicMapSelection,
  type TopicMapsOverview,
  type TopicRuleMap,
} from "./topic-maps";

const TOP_TOPICS = 3;

type DropdownMenuItem = ComponentProps<typeof DropdownMenu>["items"][number];

type CreateKind = "map" | "snapshot";
/** What the preview pane shows: a map, or what a footer entry would create. */
type Previewed = TopicMapSelection | { kind: "create"; entry: CreateKind };

/** Switches between maps and snapshots, previewing the hovered one. */
export function TopicsMapPicker({
  projectId,
  overview,
  selection,
  facetId,
  onSelect,
  usePreviewTopics,
  usePickerCost,
  processingOn,
  create,
  refresh,
  editRule,
  viewAnalysis,
  deleteMap,
}: {
  projectId: string;
  overview: TopicMapsOverview;
  selection: TopicMapSelection;
  /** The question whose top topics the preview lists. */
  facetId: string | undefined;
  onSelect: (selection: TopicMapSelection) => void;
  usePreviewTopics: UsePreviewTopics;
  usePickerCost: UsePickerCost;
  /** Automatic analysis is on for the project; live runs show Paused otherwise. */
  processingOn: boolean;
  /** Footer entries for New map and New snapshot; null hides one. */
  create?: { map: FooterEntry | null; snapshot: FooterEntry | null };
  /** Reclusters a live map now, offered inside its preview card menu. */
  refresh?: ((rule: TopicRuleMap) => FooterEntry) | null;
  /** Opens Edit map for a live map from its preview card menu. */
  editRule?: ((rule: TopicRuleMap) => FooterEntry) | null;
  /** Opens the run details sheet for a snapshot from its preview card menu. */
  viewAnalysis?: ((analysis: TopicAnalysisMap) => void) | null;
  /** Opens delete confirmation for a live map or snapshot. */
  deleteMap?: ((target: TopicDeleteTarget) => FooterEntry) | null;
}) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [previewed, setPreviewed] = useState<Previewed | null>(null);
  const [popoverContainer, setPopoverContainer] =
    useState<HTMLDivElement | null>(null);
  const selectedRule =
    selection.kind === "rule"
      ? overview.rules.find((rule) => rule.id === selection.id)
      : undefined;
  const selectedAnalysis =
    selection.kind === "analysis"
      ? overview.analyses.find((analysis) => analysis.id === selection.id)
      : undefined;
  const selectedName = selectedRule?.name ?? selectedAnalysis?.label ?? "";
  const hasCreate = Boolean(create && (create.map || create.snapshot));
  const query = search.trim().toLowerCase();
  // Paused maps sort below active ones; order is otherwise kept.
  const rules = overview.rules
    .filter((rule) => rule.name.toLowerCase().includes(query))
    .sort((a, b) => Number(a.enabled === false) - Number(b.enabled === false));
  const analyses = overview.analyses.filter((analysis) =>
    analysis.label.toLowerCase().includes(query),
  );
  const shown: Previewed = previewed ?? selection;
  const shownRule =
    shown.kind === "rule"
      ? overview.rules.find((rule) => rule.id === shown.id)
      : undefined;
  const shownAnalysis =
    shown.kind === "analysis"
      ? overview.analyses.find((analysis) => analysis.id === shown.id)
      : undefined;
  const hasPreviewPane = useMediaQuery({ query: "(min-width: 640px)" });
  const costMap = hasPreviewPane
    ? (shownRule ?? shownAnalysis)
    : (selectedRule ?? selectedAnalysis);
  const cost = usePickerCost(projectId, open ? costMap : undefined);
  const costRow: [string, ReactNode] | undefined = costMap
    ? [
        estimatedTopicCostLabel,
        <Tooltip key="cost" label={estimatedTopicCostDescription}>
          {({ getTriggerProps }) => (
            <span
              {...getTriggerProps({ tabIndex: 0 })}
              className="tabular-nums"
            >
              {cost}
            </span>
          )}
        </Tooltip>,
      ]
    : undefined;
  const isSelected = (kind: TopicMapSelection["kind"], id: string) =>
    selection.kind === kind && selection.id === id;
  function choose(next: TopicMapSelection) {
    onSelect(next);
    changeOpen(false);
  }
  function changeOpen(next: boolean) {
    setOpen(next);
    if (!next) {
      setSearch("");
      setPreviewed(null);
    }
  }
  function menuItem({
    id,
    title,
    icon,
    entry,
    variant,
  }: {
    id: string;
    title: string;
    icon: IconComponent;
    entry: FooterEntry;
    variant?: "destructive";
  }): DropdownMenuItem {
    return {
      id,
      type: "item",
      title,
      icon,
      variant,
      disabled: entry.disabledReason
        ? { reason: entry.disabledReason }
        : undefined,
      description: entry.disabledReason,
      onClick: () => {
        changeOpen(false);
        entry.onSelect();
      },
    };
  }

  function ruleMenuItems(rule: TopicRuleMap): DropdownMenuItem[] {
    const items: DropdownMenuItem[] = [];
    const editEntry = editRule ? editRule(rule) : null;
    if (editEntry) {
      items.push(
        menuItem({
          id: `edit-${rule.id}`,
          title: "Edit map",
          icon: Pencil,
          entry: editEntry,
        }),
      );
    }
    const ruleRefresh = refresh ? refresh(rule) : null;
    if (ruleRefresh) {
      items.push(
        menuItem({
          id: `refresh-${rule.id}`,
          title: "Refresh",
          icon: RefreshCw,
          entry: ruleRefresh,
        }),
      );
    }
    const delEntry = deleteMap
      ? deleteMap({ kind: "rule", id: rule.id, name: rule.name })
      : null;
    if (delEntry) {
      if (items.length > 0)
        items.push({ id: `sep-${rule.id}`, type: "separator" });
      items.push(
        menuItem({
          id: `delete-${rule.id}`,
          title: "Delete live map",
          icon: Trash2,
          variant: "destructive",
          entry: delEntry,
        }),
      );
    }
    return items;
  }

  function analysisMenuItems(analysis: TopicAnalysisMap): DropdownMenuItem[] {
    const items: DropdownMenuItem[] = [];
    if (viewAnalysis) {
      items.push(
        menuItem({
          id: `view-${analysis.id}`,
          title: "View run",
          icon: History,
          entry: { onSelect: () => viewAnalysis(analysis) },
        }),
      );
    }
    const delEntry = deleteMap
      ? deleteMap({ kind: "analysis", id: analysis.id, name: analysis.label })
      : null;
    if (delEntry) {
      if (items.length > 0)
        items.push({ id: `sep-${analysis.id}`, type: "separator" });
      items.push(
        menuItem({
          id: `delete-${analysis.id}`,
          title: "Delete snapshot",
          icon: Trash2,
          variant: "destructive",
          entry: delEntry,
        }),
      );
    }
    return items;
  }

  /** Phones have no preview card, so each row carries its map's actions. */
  function rowMenu(name: string, items: DropdownMenuItem[]) {
    if (hasPreviewPane || items.length === 0) return undefined;
    return <MapActionMenu ariaLabel={`Actions for ${name}`} items={items} />;
  }

  return (
    <FloatingController
      open={open}
      onOpenChange={changeOpen}
      interaction="click"
      placement="bottom-start"
      isScrollable
      renderContent={(floatingProps) => (
        <div
          {...floatingProps}
          aria-label="Topic maps"
          className="ph-no-capture z-50 w-200 max-w-[calc(100vw-2rem)]"
        >
          <PopoverLayerProvider container={popoverContainer}>
            <div className="bg-popover text-popover-foreground flex max-h-[inherit] overflow-hidden rounded-lg border shadow-md">
              <div className="flex w-full min-w-0 flex-col sm:w-2/5 sm:border-r">
                <label className="flex items-center gap-2 border-b px-4">
                  <Search size="base" color="tertiary" aria-hidden />
                  <input
                    type="search"
                    aria-label="Search maps"
                    placeholder="Search"
                    value={search}
                    onChange={(event) => setSearch(event.currentTarget.value)}
                    className="placeholder:text-muted-foreground h-9.5 w-full min-w-0 border-0 bg-transparent text-sm outline-hidden focus:ring-0 [&::-webkit-search-cancel-button]:hidden"
                  />
                </label>
                <div className="flex min-h-0 flex-col overflow-y-auto p-1.5">
                  <Section label={rules.length > 0 ? "Live maps" : undefined}>
                    {rules.map((rule) => (
                      <MapRow
                        key={rule.id}
                        name={rule.name}
                        meta={[
                          filterCountLabel(rule.filter),
                          samplingLabel(rule.sampling),
                          rule.enabled === false ? "Paused" : null,
                        ]}
                        selected={isSelected("rule", rule.id)}
                        onPreview={() =>
                          setPreviewed({ kind: "rule", id: rule.id })
                        }
                        onSelect={() => choose({ kind: "rule", id: rule.id })}
                        menu={rowMenu(rule.name, ruleMenuItems(rule))}
                      />
                    ))}
                  </Section>
                  {analyses.length > 0 && (
                    <Section label="Snapshots" divider>
                      {analyses.map((analysis) => (
                        <MapRow
                          key={analysis.id}
                          name={analysis.label}
                          meta={[
                            topicWindowLabel(analysis.timeRange),
                            `${analysis.traceCount.toLocaleString("en-US")} traces`,
                          ]}
                          selected={isSelected("analysis", analysis.id)}
                          onPreview={() =>
                            setPreviewed({ kind: "analysis", id: analysis.id })
                          }
                          onSelect={() =>
                            choose({ kind: "analysis", id: analysis.id })
                          }
                          menu={rowMenu(
                            analysis.label,
                            analysisMenuItems(analysis),
                          )}
                        />
                      ))}
                    </Section>
                  )}
                  {rules.length === 0 && analyses.length === 0 && (
                    <p className="text-muted-foreground px-2.5 py-2 text-sm">
                      No maps match “{search}”.
                    </p>
                  )}
                </div>
                {(hasCreate || (!hasPreviewPane && costRow)) && (
                  <div
                    className={cn(
                      "mt-auto flex flex-col border-t p-1.5",
                      !hasCreate && "sm:hidden",
                    )}
                  >
                    {!hasPreviewPane && costRow && (
                      <div className="px-2.5 py-2">
                        <PreviewRows rows={[costRow]} />
                      </div>
                    )}
                    {create?.map && (
                      <FooterButton
                        entry={create.map}
                        icon={Plus}
                        label="New live map"
                        onPreview={() =>
                          setPreviewed({ kind: "create", entry: "map" })
                        }
                        onChosen={() => changeOpen(false)}
                      />
                    )}
                    {create?.snapshot && (
                      <FooterButton
                        entry={create.snapshot}
                        icon={CalendarRange}
                        label="New snapshot"
                        onPreview={() =>
                          setPreviewed({ kind: "create", entry: "snapshot" })
                        }
                        onChosen={() => changeOpen(false)}
                      />
                    )}
                  </div>
                )}
              </div>
              {/* Too narrow on phones, where a tap selects before the preview could help. */}
              {hasPreviewPane && (
                <div className="w-3/5 min-w-0 overflow-y-auto">
                  {/* At least as tall as a map preview with three top topics, so hovering between entries keeps the popover's height. Set inside the pane so short viewports still scroll it. */}
                  <div className="min-h-97.25 p-4">
                    {shownRule && (
                      <RulePreview
                        key={shownRule.id}
                        projectId={projectId}
                        usePreviewTopics={usePreviewTopics}
                        rule={shownRule}
                        costRow={costRow}
                        facetId={facetId}
                        processingOn={processingOn}
                        menuItems={ruleMenuItems(shownRule)}
                      />
                    )}
                    {shownAnalysis && (
                      <AnalysisPreview
                        key={shownAnalysis.id}
                        projectId={projectId}
                        usePreviewTopics={usePreviewTopics}
                        analysis={shownAnalysis}
                        costRow={costRow}
                        facetId={facetId}
                        menuItems={analysisMenuItems(shownAnalysis)}
                      />
                    )}
                    {shown.kind === "create" && (
                      <CreatePreview
                        entry={shown.entry}
                        disabledReason={create?.[shown.entry]?.disabledReason}
                        processingOn={processingOn}
                      />
                    )}
                  </div>
                </div>
              )}
            </div>
          </PopoverLayerProvider>
          <div
            className="isolate"
            data-layer="popover"
            ref={setPopoverContainer}
          />
        </div>
      )}
    >
      {({ getTriggerProps }) => (
        <button
          {...getTriggerProps()}
          type="button"
          aria-label={`Topic map: ${selectedName}`}
          className={cn(
            "ph-no-capture text-foreground hover:bg-accent focus-visible:ring-ring inline-flex h-7 max-w-72 min-w-0 items-center gap-1.5 rounded-sm border pr-2 text-xs font-bold focus-visible:ring-2 focus-visible:outline-hidden md:h-7",
            // A leading badge sits closer to the border than plain text.
            selectedRule || selectedAnalysis ? "pl-1" : "pl-2",
          )}
        >
          {selectedRule && (
            <LiveBadge
              paused={!processingOn || selectedRule.enabled === false}
            />
          )}
          {selectedAnalysis && <SnapshotBadge />}
          <span className="truncate" title={selectedName}>
            {selectedName}
          </span>
          <DropdownIndicator />
        </button>
      )}
    </FloatingController>
  );
}

type FooterEntry = { onSelect: () => void; disabledReason?: string };

function FooterButton({
  entry,
  icon: Icon,
  label,
  onPreview,
  onChosen,
}: {
  entry: FooterEntry;
  icon: IconComponent;
  label: string;
  /** Shows what the entry would do in the preview pane. */
  onPreview?: () => void;
  onChosen: () => void;
}) {
  // Touch screens show no tooltip, so a disabled entry's reason is on screen.
  const button = (
    <button
      type="button"
      disabled={Boolean(entry.disabledReason)}
      onMouseEnter={onPreview}
      onFocus={onPreview}
      onClick={() => {
        onChosen();
        entry.onSelect();
      }}
      className="hover:bg-accent focus-visible:bg-accent flex w-full items-start gap-2 rounded-md px-2.5 py-2 text-left text-sm focus-visible:outline-hidden disabled:cursor-not-allowed disabled:opacity-50"
    >
      {/* Centered on the label's first line, not on a two-line entry. */}
      <span className="flex h-5 shrink-0 items-center">
        <Icon size="base" color="default" aria-hidden />
      </span>
      <span className="flex min-w-0 flex-col gap-0.5">
        <span className="truncate" title={label}>
          {label}
        </span>
        {entry.disabledReason && (
          <span className="text-muted-foreground text-xs">
            {entry.disabledReason}
          </span>
        )}
      </span>
    </button>
  );
  if (!entry.disabledReason || !onPreview) return button;
  return (
    // Disabled buttons fire no pointer events, so the wrapper starts the preview.
    <span
      onMouseEnter={onPreview}
      className="flex w-full cursor-not-allowed [&>button]:pointer-events-none"
    >
      {button}
    </span>
  );
}

/** A snapshot's badge: a fixed map that never updates. */
function SnapshotBadge() {
  return <Badge text="SNAPSHOT" size="sm" color="info" />;
}

/** A map's state: LIVE, or PAUSED when stopped. */
function LiveBadge({ paused }: { paused: boolean }) {
  return paused ? (
    <Badge text="PAUSED" size="sm" color="filled" />
  ) : (
    <Badge text="LIVE" size="sm" color="success" />
  );
}

function Section({
  label,
  divider = false,
  children,
}: {
  label?: string;
  divider?: boolean;
  children: ReactNode;
}) {
  return (
    <div
      className={cn(
        "flex flex-col",
        divider && "-mx-1.5 mt-1.5 border-t px-1.5 pt-1.5",
      )}
    >
      {label && (
        <div className="flex items-baseline justify-between gap-2 px-2.5 pt-1.5 pb-1">
          <span className="text-muted-foreground text-xs font-bold">
            {label}
          </span>
        </div>
      )}
      {children}
    </div>
  );
}

function MapActionMenu({
  ariaLabel,
  items,
}: {
  ariaLabel: string;
  items: DropdownMenuItem[];
}) {
  return (
    <DropdownMenu ariaLabel={ariaLabel} placement="bottom-end" items={items}>
      {({ getTriggerProps }) => (
        <IconButton
          {...getTriggerProps()}
          icon={EllipsisVertical}
          label={ariaLabel}
          size="sm"
          variant="ghost"
        />
      )}
    </DropdownMenu>
  );
}

function MapRow({
  name,
  meta,
  selected,
  onPreview,
  onSelect,
  menu,
}: {
  name: string;
  meta: (string | null)[];
  selected: boolean;
  onPreview: () => void;
  onSelect: () => void;
  /** Sits after the row's select button, outside it. */
  menu?: ReactNode;
}) {
  const metaText = meta.filter(Boolean).join(" · ");
  return (
    <div className="hover:bg-accent has-focus-visible:bg-accent flex items-center rounded-md">
      <button
        type="button"
        aria-pressed={selected}
        onMouseEnter={onPreview}
        onFocus={onPreview}
        onClick={onSelect}
        className="flex min-w-0 flex-1 items-center justify-between gap-3 px-2.5 py-2 text-left focus-visible:outline-hidden"
      >
        <span className="flex min-w-0 flex-col gap-0.5">
          <span className="flex min-w-0 items-center gap-2">
            <span className="truncate text-sm" title={name}>
              {name}
            </span>
          </span>
          <span
            className="text-muted-foreground truncate text-xs"
            title={metaText}
          >
            {metaText}
          </span>
        </span>
        {selected && <Check size="base" color="default" aria-hidden />}
      </button>
      {menu && <div className="shrink-0 pr-1">{menu}</div>}
    </div>
  );
}

function PreviewHeader({
  name,
  badge,
  action,
}: {
  name: string;
  badge?: ReactNode;
  /** Sits at the card's top right. */
  action?: ReactNode;
}) {
  return (
    // As tall as the small action button, so every preview's title sits at the same spot.
    <div className="flex h-7 min-w-0 items-center gap-3">
      <div className="flex min-w-0 items-center gap-2">
        <span className="truncate text-base font-bold" title={name}>
          {name}
        </span>
        {badge}
      </div>
      {action && <div className="ml-auto shrink-0">{action}</div>}
    </div>
  );
}

function PreviewRows({ rows }: { rows: [string, ReactNode][] }) {
  return (
    <dl className="grid grid-cols-[minmax(6rem,max-content)_minmax(0,1fr)] items-start gap-x-4 gap-y-2 text-sm">
      {rows.map(([label, value]) => (
        <div key={label} className="contents">
          {/* Rows match the filter chip's height so plain values line up with it. */}
          <dt className="text-muted-foreground flex min-h-5.75 items-center">
            {label}
          </dt>
          <dd className="flex min-h-5.75 min-w-0 items-center">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function FilterValue({ filter }: { filter: TopicRuleMap["filter"] }) {
  const parts = topicFilterParts(filter);
  if (parts.length === 0) return <span>All traces</span>;
  return (
    <span className="flex flex-wrap gap-1">
      {parts.map((part, index) => (
        <TopicFilterChip key={index} {...part} />
      ))}
    </span>
  );
}

function RulePreview({
  projectId,
  rule,
  costRow,
  facetId,
  usePreviewTopics,
  processingOn,
  menuItems,
}: {
  projectId: string;
  usePreviewTopics: UsePreviewTopics;
  rule: TopicRuleMap;
  costRow: [string, ReactNode] | undefined;
  facetId: string | undefined;
  processingOn: boolean;
  menuItems?: DropdownMenuItem[];
}) {
  const results = usePreviewTopics(projectId, { kind: "rule", id: rule.id });
  const top = topTopicsOf(results, facetId);
  const hasMenu = Boolean(menuItems && menuItems.length > 0);
  const { lastRefitAt } = rule;
  return (
    <div className="flex flex-col gap-4">
      <PreviewHeader
        name={rule.name}
        badge={<LiveBadge paused={!processingOn || rule.enabled === false} />}
        action={
          hasMenu ? (
            <MapActionMenu
              ariaLabel={`Actions for ${rule.name}`}
              items={menuItems!}
            />
          ) : undefined
        }
      />
      <PreviewRows
        rows={[
          ["Filter", <FilterValue key="filter" filter={rule.filter} />],
          ["Sample", samplingLabel(rule.sampling)],
          ...(rule.createdAt
            ? [["Since", topicDayLabel(rule.createdAt)] as [string, ReactNode]]
            : []),
          ...(lastRefitAt
            ? [
                [
                  "Clusters processed",
                  <Tooltip
                    key="processed"
                    label={topicRuleFreshnessDetail(rule, Date.now())}
                  >
                    {({ getTriggerProps }) => (
                      <span {...getTriggerProps({ tabIndex: 0 })}>
                        {formatCompactRelativeTime(new Date(lastRefitAt))}
                      </span>
                    )}
                  </Tooltip>,
                ] as [string, ReactNode],
              ]
            : []),
          ...(costRow ? [costRow] : []),
        ]}
      />
      {top && <TopTopics {...top} />}
    </div>
  );
}

function AnalysisPreview({
  projectId,
  analysis,
  costRow,
  facetId,
  usePreviewTopics,
  menuItems,
}: {
  projectId: string;
  usePreviewTopics: UsePreviewTopics;
  analysis: TopicAnalysisMap;
  costRow: [string, ReactNode] | undefined;
  facetId: string | undefined;
  menuItems?: DropdownMenuItem[];
}) {
  const results = usePreviewTopics(projectId, {
    kind: "analysis",
    id: analysis.id,
  });
  const top = topTopicsOf(results, facetId);
  const hasMenu = Boolean(menuItems && menuItems.length > 0);
  return (
    <div className="flex flex-col gap-4">
      <PreviewHeader
        name={analysis.label}
        badge={<SnapshotBadge />}
        action={
          hasMenu ? (
            <MapActionMenu
              ariaLabel={`Actions for ${analysis.label}`}
              items={menuItems!}
            />
          ) : undefined
        }
      />
      <PreviewRows
        rows={[
          ["Filter", <FilterValue key="filter" filter={analysis.filter} />],
          ["Window", topicWindowLabel(analysis.timeRange)],
          ["Traces", analysis.traceCount.toLocaleString("en-US")],
          ...(costRow ? [costRow] : []),
        ]}
      />
      {top && <TopTopics {...top} />}
    </div>
  );
}

const CREATE_EXPLANATIONS: Record<
  CreateKind,
  {
    title: string;
    summary: string;
    points: { icon: IconComponent; text: string }[];
    bestFor: string;
  }
> = {
  map: {
    title: "New live map",
    summary:
      "Groups matching traces into topics and keeps sorting new ones in.",
    points: [
      {
        icon: Layers,
        text: `Starts from existing summaries plus up to ${TOPIC_SETUP_BACKFILL_LIMIT.toLocaleString("en-US")} recent traces.`,
      },
      {
        icon: Radio,
        text: "Analyzes new traces at your sampling rate.",
      },
      {
        icon: RefreshCw,
        text: "Refits nightly.",
      },
    ],
    bestFor: "Production traffic over time.",
  },
  snapshot: {
    title: "New snapshot",
    summary:
      "Groups matching traces from a past time window into topics, once.",
    points: [
      {
        icon: CalendarRange,
        text: "Covers the window you pick.",
      },
      {
        icon: Sparkles,
        text: "Can summarize more traces first.",
      },
      {
        icon: Camera,
        text: "Runs once, then never changes.",
      },
    ],
    bestFor: "One-off checks after a release or incident.",
  },
};

/** What a footer entry creates, shown while it is hovered or focused. */
function CreatePreview({
  entry,
  disabledReason,
  processingOn,
}: {
  entry: CreateKind;
  disabledReason?: string;
  processingOn: boolean;
}) {
  const explanation = CREATE_EXPLANATIONS[entry];
  const notice =
    disabledReason ??
    (entry === "map" && !processingOn
      ? "Automatic analysis is off, so a new map stays paused until it’s turned on."
      : undefined);
  return (
    <div className="flex flex-col gap-4">
      <PreviewHeader
        name={explanation.title}
        badge={
          entry === "map" ? (
            <LiveBadge paused={!processingOn} />
          ) : (
            <SnapshotBadge />
          )
        }
      />
      <p className="text-muted-foreground text-sm">{explanation.summary}</p>
      <ul className="flex flex-col gap-2 text-sm">
        {explanation.points.map(({ icon: Icon, text }) => (
          <li key={text} className="flex items-start gap-2">
            <span className="flex h-5 shrink-0 items-center">
              <Icon size="base" color="tertiary" aria-hidden />
            </span>
            {text}
          </li>
        ))}
      </ul>
      <p className="text-sm">
        <span className="text-muted-foreground">Best for: </span>
        {explanation.bestFor}
      </p>
      {notice ? <Banner variant="warning">{notice}</Banner> : null}
    </div>
  );
}

type PreviewFacet = {
  facetId: string;
  name: string;
  topics: { id: string; name: string; count: number }[];
};

export type UsePickerCost = (
  projectId: string,
  map: TopicRuleMap | TopicAnalysisMap | undefined,
) => string;

/** Topics of one map for the preview pane; null skips the request. */
export type UsePreviewTopics = (
  projectId: string,
  map: TopicMapSelection | null,
) => { facets: PreviewFacet[] | undefined; loading: boolean };

/** The question's largest topics, or null while loading or when there are none. */
function topTopicsOf(
  results: ReturnType<UsePreviewTopics>,
  facetId: string | undefined,
) {
  if (results.loading) return null;
  const facet =
    results.facets?.find((item) => item.facetId === facetId) ??
    results.facets?.[0];
  if (!facet) return null;
  const topics = [...facet.topics]
    .sort((a, b) => b.count - a.count)
    .slice(0, TOP_TOPICS);
  return topics.length > 0 ? { facetName: facet.name, topics } : null;
}

/** The question's largest topics, colored like the treemap's first tiles. */
function TopTopics({
  facetName,
  topics,
}: {
  facetName: string;
  topics: PreviewFacet["topics"];
}) {
  const maxCount = Math.max(1, ...topics.map((topic) => topic.count));
  return (
    <div className="flex flex-col gap-3">
      <span className="text-muted-foreground text-xs font-bold">
        {`Top ${pluralLabel(facetName)}`}
      </span>
      {topics.map((topic, rank) => (
        <div key={topic.id} className="flex flex-col gap-1.5">
          <span className="flex min-w-0 items-baseline justify-between gap-3">
            <span className="truncate text-sm" title={topic.name}>
              {topic.name}
            </span>
            <span className="text-muted-foreground shrink-0 font-mono text-xs">
              {topic.count.toLocaleString("en-US")}
            </span>
          </span>
          <span aria-hidden className="bg-muted h-1.5 w-full rounded-full">
            <span
              className="block h-full rounded-full"
              style={{
                width: `${(topic.count / maxCount) * 100}%`,
                backgroundColor: treemapSwatchColor(rank),
              }}
            />
          </span>
        </div>
      ))}
    </div>
  );
}

/** A question name as a plural label, e.g. "Intent" as "intents". */
function pluralLabel(name: string) {
  const lower = name.toLowerCase();
  return lower.endsWith("s") ? lower : `${lower}s`;
}
