import { RadioCardGroup } from "@/src/components/design-system/RadioCardGroup/RadioCardGroup";
import {
  type Levels,
  matchingPreset,
  type Preset,
  presetLevels,
  type ScopeSection,
} from "@/src/features/oauth/scopes";

const PRESETS: { value: Preset; label: string }[] = [
  { value: "read", label: "Read only" },
  { value: "write", label: "Read and write" },
];

/** AccessPicker sets every section to read-only or read-write at once; neither is picked once a section differs. */
export function AccessPicker({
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
    <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
      <span className="text-sm font-bold">Access</span>
      <div className="sm:w-72">
        <RadioCardGroup
          aria-label="Access"
          options={PRESETS.map((option) => ({ ...option, disabled }))}
          value={matchingPreset(sections, levels)}
          onValueChange={(next) => onLevelsChange(presetLevels(sections, next))}
        />
      </div>
    </div>
  );
}
