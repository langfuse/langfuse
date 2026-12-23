import {
  ChevronRight,
  FileText,
  Gauge,
  Info,
  LayoutDashboard,
  Link,
  ListTree,
  Sparkles,
  TriangleAlert,
  type IconComponent,
} from "@langfuse/icons";
import { type ReactNode, useState } from "react";

import { Button } from "@/src/components/design-system/Button/Button";
import { Form } from "@/src/components/design-system/Form/Form";
import { RadioCardGroup } from "@/src/components/design-system/RadioCardGroup/RadioCardGroup";
import { LangfuseIcon } from "@/src/components/design-system/LangfuseIcon/LangfuseIcon";
import { PermissionLevelPicker } from "@/src/features/oauth/components/PermissionLevelPicker";
import {
  describeScope,
  type PermissionGroup,
  type PermissionLevel,
  presetLevel,
} from "@/src/features/oauth/scopes";
import { cn } from "@/src/utils/tailwind";

type PermissionPreset = "none" | "read" | "write";

type AccessLevel = Exclude<PermissionPreset, "none">;

const ACCESS_OPTIONS: { value: AccessLevel; label: string }[] = [
  { value: "read", label: "Read only" },
  { value: "write", label: "Read and write" },
];

const ACCESS_DESCRIPTIONS: Record<AccessLevel | "custom", string> = {
  read: "It can look at your data but not change it.",
  write: "It can also create, change and delete data.",
  custom: "Custom access, as set per resource below.",
};

type OAuthConsentCardProps = {
  clientName: string;
  verified: boolean;
  /** The code goes to a program on this device, which can claim any name. */
  local: boolean;
  /** The host that published the client's metadata document, if it has one. */
  clientHost: string | null;
  redirectTarget: string;
  userEmail: string | null;
  /** One group per resource the client asked for, in display order. */
  groups: PermissionGroup[];
  levels: Record<string, PermissionLevel>;
  onLevelsChange: (levels: Record<string, PermissionLevel>) => void;
  onDecide: (approve: boolean) => void;
  /** The answer being sent, or null while the user has not answered. */
  pending: "approve" | "deny" | null;
  /** Why the user cannot authorize yet, or null when they can. */
  blockedReason: string | null;
  /** The organization picker. */
  children: ReactNode;
  error: string | null;
};

/** rowOptions offers only the levels the resource has, so a read-only resource shows None and Read. */
function rowOptions(group: PermissionGroup) {
  if (group.scopes.allow) {
    return [
      { value: "none" as const, label: "None" },
      { value: "allow" as const, label: "Allow" },
    ];
  }
  return [
    { value: "none" as const, label: "None" },
    ...(group.scopes.read ? [{ value: "read" as const, label: "Read" }] : []),
    ...(group.scopes.write
      ? [{ value: "write" as const, label: "Write" }]
      : []),
  ];
}

/** presetOptions offers only the "set all" levels that change something for these groups. */
function presetOptions(groups: PermissionGroup[]) {
  const differs = (a: PermissionPreset, b: PermissionPreset) =>
    groups.some((g) => presetLevel(g, a) !== presetLevel(g, b));
  return [
    { value: "none" as const, label: "None" },
    ...(differs("read", "none")
      ? [{ value: "read" as const, label: "Read" }]
      : []),
    ...(differs("write", "read")
      ? [{ value: "write" as const, label: "Write" }]
      : []),
  ];
}

/** matchingPreset is the offered "set all" level every group is at, if there is one; equivalent levels are offered only once. */
function matchingPreset(
  groups: PermissionGroup[],
  levels: Record<string, PermissionLevel>,
): PermissionPreset | null {
  const preset = presetOptions(groups).find(({ value }) =>
    groups.every((g) => (levels[g.key] ?? "none") === presetLevel(g, value)),
  );
  return preset?.value ?? null;
}

function applyPreset(
  groups: PermissionGroup[],
  levels: Record<string, PermissionLevel>,
  preset: PermissionPreset,
): Record<string, PermissionLevel> {
  const next = { ...levels };
  for (const g of groups) next[g.key] = presetLevel(g, preset);
  return next;
}

/** tally counts, per kind, the resources granted at the current levels and those that offer it. */
function tally(
  groups: PermissionGroup[],
  levels: Record<string, PermissionLevel>,
) {
  const count = { read: 0, readOf: 0, write: 0, writeOf: 0 };
  for (const group of groups) {
    const level = levels[group.key] ?? "none";
    if (group.scopes.read) {
      count.readOf++;
      if (level === "read" || level === "write") count.read++;
    }
    if (group.scopes.write || group.scopes.allow) {
      count.writeOf++;
      if (level === "write" || level === "allow") count.write++;
    }
  }
  return count;
}

const LEVEL_NAMES = { read: "Read", write: "Write", allow: "Allow" } as const;

function description(group: PermissionGroup): string {
  return (["read", "write", "allow"] as const)
    .flatMap((level) => {
      const scope = group.scopes[level];
      return scope ? [`${LEVEL_NAMES[level]}: ${describeScope(scope)}`] : [];
    })
    .join("\n");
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

function Section({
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
  levels: Record<string, PermissionLevel>;
  onLevelsChange: (levels: Record<string, PermissionLevel>) => void;
  open: boolean;
  onToggle: () => void;
  disabled: boolean;
}) {
  const count = tally(groups, levels);
  const Icon = SECTION_ICONS[name] ?? ListTree;
  const contents = groups.map((g) => g.label).join(", ");
  const panelId = `consent-section-${name.replace(/\W+/g, "-")}`;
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
              <Counts count={count} />
            </span>
            <span className="text-muted-foreground text-xs">{contents}</span>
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
          {groups.map((group) => {
            const level = levels[group.key] ?? "none";
            return (
              <li
                key={group.key}
                className="flex items-center justify-between gap-3 py-1.5 pr-4 pl-[4.25rem]"
              >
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
                    title={description(group)}
                    aria-label={description(group)}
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
                    onValueChange={(next) =>
                      onLevelsChange({ ...levels, [group.key]: next })
                    }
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
          })}
        </ul>
      ) : null}
    </li>
  );
}

export function OAuthConsentCard({
  clientName,
  verified,
  local,
  clientHost,
  redirectTarget,
  userEmail,
  groups,
  levels,
  onLevelsChange,
  onDecide,
  pending,
  blockedReason,
  children,
  error,
}: OAuthConsentCardProps) {
  const busy = pending !== null;
  const count = tally(groups, levels);
  const preset = matchingPreset(groups, levels);
  const access = preset === "none" ? null : preset;
  // Nothing to pick when the client asked for no writes, or for nothing but writes.
  const canPickAccess = presetOptions(groups).length === 3;
  const sections = [...new Set(groups.map((g) => g.section))];
  const [open, setOpen] = useState<Set<string>>(() => new Set());
  const allOpen = open.size === sections.length;
  const toggle = (section: string) =>
    setOpen((current) => {
      const next = new Set(current);
      if (!next.delete(section)) next.add(section);
      return next;
    });

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col items-center gap-1.5 text-center">
        <div className="mb-1 flex items-center gap-2" aria-hidden>
          <div className="bg-card flex size-11 items-center justify-center rounded-xl border shadow-sm">
            <LangfuseIcon size={32} alt="" />
          </div>
          <span className="text-muted-foreground flex">
            <Link size="sm" color="inherit" />
          </span>
          <div className="bg-muted text-foreground ph-no-capture flex size-11 items-center justify-center rounded-xl border text-base font-bold shadow-sm">
            {clientName.charAt(0).toUpperCase()}
          </div>
        </div>
        <h1 className="text-primary ph-no-capture text-xl font-bold tracking-tight">
          Authorize {clientName}
        </h1>
        <p className="text-muted-foreground ph-no-capture text-sm">
          {clientName} is requesting access to your Langfuse data.
        </p>
        <p className="text-muted-foreground ph-no-capture flex flex-wrap items-center justify-center gap-x-1.5 gap-y-1 text-xs">
          {userEmail ? (
            <span className="text-foreground font-bold">{userEmail}</span>
          ) : null}
          {clientHost ? (
            <>
              <span aria-hidden>·</span>
              <span title="Publisher of the client">{clientHost}</span>
            </>
          ) : null}
          <span
            title={
              verified
                ? "A well-known application, receiving access on its own website."
                : "Langfuse cannot confirm who runs this application."
            }
          >
            <span
              className={cn(
                "rounded-sm px-1.5 py-0.5 text-xs",
                verified
                  ? "bg-light-green text-dark-green"
                  : "bg-light-yellow text-dark-yellow",
              )}
            >
              {verified ? "Verified" : "Unverified"}
            </span>
          </span>
        </p>
      </div>

      <div className="bg-card flex max-h-[calc(100vh-17rem)] flex-col overflow-hidden rounded-lg border shadow-sm">
        <div className="flex shrink-0 flex-col gap-4 p-4">
          {children}
          {canPickAccess ? (
            <Form.Field
              label="Access"
              description={ACCESS_DESCRIPTIONS[access ?? "custom"]}
            >
              {(field) => (
                <RadioCardGroup
                  id={field.id}
                  aria-label="Access"
                  aria-describedby={field.inputDescribedById}
                  options={ACCESS_OPTIONS}
                  value={access}
                  onValueChange={(next) =>
                    onLevelsChange(applyPreset(groups, levels, next))
                  }
                />
              )}
            </Form.Field>
          ) : null}
        </div>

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

        <p className="bg-light-blue text-dark-blue mx-4 mb-2 flex shrink-0 items-start gap-2 rounded-md px-3 py-2 text-xs">
          <span className="flex h-lh shrink-0 items-center">
            <Info size="sm" color="inherit" aria-hidden />
          </span>
          <span>
            <span className="font-bold">Your role still applies.</span> It never
            gets more than you can do, and never manages members, API keys, SSO
            or billing.
          </span>
        </p>

        <ul className="divide-border/60 min-h-0 flex-1 divide-y overflow-y-auto border-t">
          {sections.map((section) => (
            <Section
              key={section}
              name={section}
              groups={groups.filter((g) => g.section === section)}
              levels={levels}
              onLevelsChange={onLevelsChange}
              open={open.has(section)}
              onToggle={() => toggle(section)}
              disabled={busy}
            />
          ))}
        </ul>

        <div className="flex shrink-0 flex-col gap-3 border-t px-4 py-3">
          {error ? (
            <p role="alert" className="text-destructive text-sm">
              {error}
            </p>
          ) : null}
          {verified ? null : (
            <p
              role="note"
              className="bg-light-yellow text-dark-yellow ph-no-capture flex items-start gap-2 rounded-md px-3 py-2 text-xs"
            >
              <span className="flex h-lh shrink-0 items-center">
                <TriangleAlert size="sm" color="inherit" aria-hidden />
              </span>
              {local ? (
                <span>
                  This app identifies itself as{" "}
                  <span className="font-bold">{clientName}</span>. Continue only
                  if you started this sign-in from{" "}
                  <span className="font-bold">{clientName}</span>.
                </span>
              ) : (
                <span>
                  Langfuse has not verified{" "}
                  <span className="font-bold">{clientName}</span>
                  {clientHost ? ` (published by ${clientHost})` : ""}. Continue
                  only if you trust it and started this sign-in from it.
                </span>
              )}
            </p>
          )}
          <p className="text-muted-foreground text-xs">
            Once you authorize, you will be redirected to{" "}
            <span className="text-foreground ph-no-capture font-bold break-all">
              {redirectTarget}
            </span>
            .
          </p>
          <div className="flex items-center justify-end gap-2">
            {blockedReason ? (
              <span className="text-muted-foreground mr-auto text-xs">
                {blockedReason}
              </span>
            ) : null}
            <Button
              text="Cancel"
              variant="secondary"
              size="sm"
              onClick={() => onDecide(false)}
              loading={pending === "deny"}
              disabled={busy}
            />
            <Button
              text={`Authorize ${clientName}`}
              size="sm"
              onClick={() => onDecide(true)}
              loading={pending === "approve"}
              disabled={busy || blockedReason !== null}
            />
          </div>
        </div>
      </div>

      <p className="text-muted-foreground text-center text-xs">
        Disconnect any time in Account settings → Connected applications.
      </p>
    </div>
  );
}
