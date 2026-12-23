import {
  describeScope,
  type PermissionGroup,
  type PermissionLevel,
  presetLevel,
} from "@/src/features/oauth/scopes";

/** Levels is the level the user picked per resource, by group key. */
export type Levels = Record<string, PermissionLevel>;

/** Preset is a "set all" choice over several resources. */
type Preset = "none" | "read" | "write";

const LEVEL_LABELS: Record<PermissionLevel, string> = {
  none: "None",
  read: "Read",
  write: "Write",
  allow: "Allow",
};

export const levelOf = (levels: Levels, group: PermissionGroup) =>
  levels[group.key] ?? "none";

/** rowOptions offers only the levels the resource has, so a read-only resource shows None and Read. */
export function rowOptions(group: PermissionGroup) {
  const granted: PermissionLevel[] = group.scopes.allow
    ? ["allow"]
    : (["read", "write"] as const).filter((level) => group.scopes[level]);
  return (["none", ...granted] as const).map((value) => ({
    value,
    label: LEVEL_LABELS[value],
  }));
}

/** presetOptions offers only the "set all" levels that change something for these groups. */
export function presetOptions(groups: PermissionGroup[]) {
  const differs = (a: Preset, b: Preset) =>
    groups.some((g) => presetLevel(g, a) !== presetLevel(g, b));
  const presets: Preset[] = ["none"];
  if (differs("read", "none")) presets.push("read");
  if (differs("write", "read")) presets.push("write");
  return presets.map((value) => ({ value, label: LEVEL_LABELS[value] }));
}

/** matchingPreset is the offered "set all" level every group is at, if there is one; equivalent levels are offered only once. */
export function matchingPreset(groups: PermissionGroup[], levels: Levels) {
  const match = presetOptions(groups).find(({ value }) =>
    groups.every((g) => levelOf(levels, g) === presetLevel(g, value)),
  );
  return match?.value ?? null;
}

export function applyPreset(
  groups: PermissionGroup[],
  levels: Levels,
  preset: Preset,
): Levels {
  return {
    ...levels,
    ...Object.fromEntries(groups.map((g) => [g.key, presetLevel(g, preset)])),
  };
}

/** offersAccessChoice is false when the client asked for no writes, or for nothing but writes: then read-only and read-write are the same. */
export function offersAccessChoice(groups: PermissionGroup[]): boolean {
  return presetOptions(groups).length === 3;
}

/** tally counts, per kind, the resources granted at the current levels and those that offer it. */
export function tally(groups: PermissionGroup[], levels: Levels) {
  const count = { read: 0, readOf: 0, write: 0, writeOf: 0 };
  for (const group of groups) {
    const level = levelOf(levels, group);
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

/** scopeDetails lists what each level of a resource grants, one per line. */
export function scopeDetails(group: PermissionGroup): string {
  return (["read", "write", "allow"] as const)
    .flatMap((level) => {
      const scope = group.scopes[level];
      return scope ? [`${LEVEL_LABELS[level]}: ${describeScope(scope)}`] : [];
    })
    .join("\n");
}
