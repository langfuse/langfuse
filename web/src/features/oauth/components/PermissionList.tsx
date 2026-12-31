import upperFirst from "lodash/upperFirst";

import { InfoHint } from "@/src/components/design-system/InfoHint/InfoHint";
import { Tabs } from "@/src/components/design-system/Tabs/Tabs";
import {
  ACCESS_LABELS,
  levelOf,
  type Levels,
  type PermissionLevel,
  type ScopeSection,
} from "@/src/features/oauth/scopes";

/** PermissionList fills the rest of the consent panel with one row per section, which scrolls. */
export function PermissionList({
  sections,
  levels,
  onLevelsChange,
  disabled,
}: {
  sections: ScopeSection[];
  levels: Levels;
  onLevelsChange: (levels: Levels) => void;
  disabled: boolean;
}) {
  return (
    <>
      <div className="shrink-0 border-t px-4 pt-3 pb-2">
        <h2 className="text-sm font-bold">Permissions</h2>
        <p className="text-muted-foreground text-xs">
          Your role still applies: it never gets more than you can do, and never
          manages members, API keys, SSO or billing.
        </p>
      </div>
      <ul className="divide-border/60 divide-y border-t sm:min-h-0 sm:flex-1 sm:overflow-y-auto">
        {sections.map((section) => (
          <PermissionRow
            key={section.name}
            section={section}
            level={levelOf(levels, section)}
            onLevelChange={(level) =>
              onLevelsChange({ ...levels, [section.name]: level })
            }
            disabled={disabled}
          />
        ))}
      </ul>
    </>
  );
}

const LEVELS: PermissionLevel[] = ["none", "read", "write"];

/** A section with only scopes without levels, like the gateway's, states what it grants instead of offering levels. */
function PermissionRow({
  section,
  level,
  onLevelChange,
  disabled,
}: {
  section: ScopeSection;
  level: PermissionLevel;
  onLevelChange: (level: PermissionLevel) => void;
  disabled: boolean;
}) {
  const options = LEVELS.filter(
    (option) => option === "none" || section.scopes[option].length > 0,
  );
  const pickable = options.length > 1;
  return (
    <li className="flex items-center justify-between gap-3 px-4 py-2.5">
      <div className="flex min-w-0 flex-col">
        <span className="flex items-center gap-1 text-sm font-bold">
          {section.name}
          {pickable ? (
            <InfoHint
              label={`${section.name} resources`}
              content={resourceSummary(section)}
            />
          ) : null}
        </span>
        <span className="text-muted-foreground text-xs">
          {section.description}
        </span>
      </div>
      {pickable ? (
        <Tabs
          activationMode="manual"
          value={level}
          onValueChange={(next) => {
            const picked = options.find((option) => option === next);
            if (picked) onLevelChange(picked);
          }}
        >
          <Tabs.List
            variant="inset"
            size="sm"
            aria-label={`${section.name} access`}
          >
            {options.map((option) => (
              <Tabs.Trigger
                key={option}
                value={option}
                label={ACCESS_LABELS[option]}
                disabled={disabled}
              />
            ))}
          </Tabs.List>
        </Tabs>
      ) : null}
    </li>
  );
}

function resourceSummary(section: ScopeSection) {
  const all = upperFirst(
    section.resources.map((resource) => resource.label).join(", "),
  );
  const writable = section.resources
    .filter((resource) => resource.access.includes("write"))
    .map((resource) => resource.label);
  return writable.length > 0
    ? `${all}. Write applies to ${writable.join(", ")}.`
    : `${all}.`;
}
