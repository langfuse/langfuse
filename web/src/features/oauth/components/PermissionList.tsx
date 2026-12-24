import {
  ChevronRight,
  FileText,
  Gauge,
  Info,
  LayoutDashboard,
  ListTree,
  Sparkles,
  type IconComponent,
} from "@langfuse/icons";
import { useId, useState } from "react";

import { PermissionLevelPicker } from "@/src/features/oauth/components/PermissionLevelPicker";
import {
  applyPreset,
  levelOf,
  type Levels,
  matchingPreset,
  presetOptions,
  rowOptions,
  scopeDetails,
  tally,
} from "@/src/features/oauth/components/permissionLevels";
import {
  type PermissionGroup,
  type PermissionLevel,
} from "@/src/features/oauth/scopes";
import { cn } from "@/src/utils/tailwind";

/**
 * PermissionList fills the rest of the consent panel: a summary with expand
 * and collapse all, then one collapsible section per product area, which
 * scrolls.
 */
export function PermissionList({
  groups,
  levels,
  onLevelsChange,
  disabled,
}: {
  groups: PermissionGroup[];
  levels: Levels;
  onLevelsChange: (levels: Levels) => void;
  disabled: boolean;
}) {
  const sections = [...new Set(groups.map((g) => g.section))];
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set());
  const allOpen = open.size === sections.length;
  const count = tally(groups, levels);
  const toggle = (section: string) =>
    setOpen((current) => {
      const next = new Set(current);
      if (!next.delete(section)) next.add(section);
      return next;
    });

  return (
    <>
      <div className="flex shrink-0 items-center gap-3 border-t px-4 pt-3 pb-2">
        <div className="flex min-w-0 flex-col">
          <h2 className="text-sm font-bold">Permissions</h2>
          <span className="text-muted-foreground text-xs" aria-live="polite">
            {count.read} of {count.readOf} read · {count.write} of{" "}
            {count.writeOf} write
          </span>
        </div>
        <button
          type="button"
          onClick={() => setOpen(allOpen ? new Set() : new Set(sections))}
          className="text-muted-foreground hover:text-foreground ml-auto text-xs underline-offset-2 hover:underline"
        >
          {allOpen ? "Collapse all" : "Expand all"}
        </button>
      </div>

      <p className="text-muted-foreground mx-4 mb-2 shrink-0 text-xs">
        Your role still applies: it never gets more than you can do, and never
        manages members, API keys, SSO or billing.
      </p>

      <ul className="divide-border/60 min-h-0 flex-1 divide-y overflow-y-auto border-t">
        {sections.map((section) => (
          <PermissionSection
            key={section}
            name={section}
            groups={groups.filter((g) => g.section === section)}
            levels={levels}
            onLevelsChange={onLevelsChange}
            open={open.has(section)}
            onToggle={() => toggle(section)}
            disabled={disabled}
          />
        ))}
      </ul>
    </>
  );
}

const SECTION_ICONS: Record<string, IconComponent> = {
  Observability: ListTree,
  "Prompt management": FileText,
  Evaluation: Gauge,
  "Dashboards and alerts": LayoutDashboard,
  "AI gateway": Sparkles,
};

/** Counts summarizes what a set of resources grants, e.g. "6 read · 1 write". */
function Counts({ count }: { count: ReturnType<typeof tally> }) {
  return (
    <span className="text-muted-foreground shrink-0 text-xs">
      {count.readOf > 0 ? `${count.read} read` : null}
      {count.readOf > 0 && count.writeOf > 0 ? " · " : null}
      {count.writeOf > 0 ? (
        <span className={count.write > 0 ? "text-dark-yellow" : undefined}>
          {count.write} write
        </span>
      ) : null}
    </span>
  );
}

function PermissionSection({
  name,
  groups,
  levels,
  onLevelsChange,
  open,
  onToggle,
  disabled,
}: {
  name: string;
  groups: PermissionGroup[];
  levels: Levels;
  onLevelsChange: (levels: Levels) => void;
  open: boolean;
  onToggle: () => void;
  disabled: boolean;
}) {
  const panelId = useId();
  // Resources outside the known ones land in the "Other" section.
  const Icon = SECTION_ICONS[name] ?? ListTree;
  return (
    <li>
      <div className="hover:bg-muted/50 flex items-center gap-3 px-4 py-2.5 transition-colors">
        <button
          type="button"
          aria-expanded={open}
          aria-controls={panelId}
          onClick={onToggle}
          className="focus-visible:ring-ring flex min-w-0 flex-1 items-center gap-2.5 rounded-sm text-left focus-visible:ring-2 focus-visible:outline-hidden"
        >
          <span
            className={cn(
              "text-muted-foreground flex shrink-0 transition-transform",
              open && "rotate-90",
            )}
          >
            <ChevronRight size="sm" color="inherit" aria-hidden />
          </span>
          <span className="bg-muted text-muted-foreground flex size-7 shrink-0 items-center justify-center rounded-md">
            <Icon size="base" color="inherit" aria-hidden />
          </span>
          <span className="flex min-w-0 flex-col">
            <span className="flex items-baseline gap-2">
              <span className="truncate text-sm font-bold" title={name}>
                {name}
              </span>
              <Counts count={tally(groups, levels)} />
            </span>
            <span className="text-muted-foreground text-xs">
              {groups.map((g) => g.label).join(", ")}
            </span>
          </span>
        </button>
        <PermissionLevelPicker
          label={`${name} access`}
          options={presetOptions(groups)}
          value={matchingPreset(groups, levels)}
          onValueChange={(preset) =>
            onLevelsChange(applyPreset(groups, levels, preset))
          }
          disabled={disabled}
        />
      </div>
      {open ? (
        <ul id={panelId} className="pb-2">
          {groups.map((group) => (
            <ResourceRow
              key={group.key}
              group={group}
              level={levelOf(levels, group)}
              onLevelChange={(next) =>
                onLevelsChange({ ...levels, [group.key]: next })
              }
              disabled={disabled}
            />
          ))}
        </ul>
      ) : null}
    </li>
  );
}

function ResourceRow({
  group,
  level,
  onLevelChange,
  disabled,
}: {
  group: PermissionGroup;
  level: PermissionLevel;
  onLevelChange: (level: PermissionLevel) => void;
  disabled: boolean;
}) {
  const details = scopeDetails(group);
  return (
    <li className="flex items-center justify-between gap-3 py-1.5 pr-4 pl-[4.25rem]">
      <span
        className={cn(
          "flex min-w-0 items-center gap-1 text-sm",
          level === "none" && "text-muted-foreground",
        )}
      >
        <span className="truncate" title={group.label}>
          {group.label}
        </span>
        <span
          title={details}
          aria-label={details}
          role="img"
          className="text-muted-foreground flex shrink-0 cursor-help"
        >
          <Info size="sm" color="inherit" />
        </span>
      </span>
      <span className="flex shrink-0">
        <PermissionLevelPicker
          label={`${group.label} access`}
          options={rowOptions(group)}
          value={level}
          onValueChange={onLevelChange}
          disabled={disabled}
        />
        {/* Keeps None and Read in line with rows that offer Write. */}
        {group.scopes.read && !group.scopes.write ? (
          <span aria-hidden className="invisible px-2 text-xs">
            Write
          </span>
        ) : null}
      </span>
    </li>
  );
}
