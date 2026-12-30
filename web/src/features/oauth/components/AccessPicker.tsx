import { Button } from "@/src/components/design-system/Button/Button";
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

/** AccessPicker sets every section to read-only or read-write at once; neither is pressed once a section differs. */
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
  const preset = matchingPreset(sections, levels);
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="text-sm font-bold">Access</span>
      <div role="group" aria-label="Access" className="flex gap-2">
        {PRESETS.map(({ value, label }) => (
          <Button
            key={value}
            text={label}
            size="sm"
            variant={preset === value ? "secondary" : "outline"}
            aria-pressed={preset === value}
            disabled={disabled}
            onClick={() => onLevelsChange(presetLevels(sections, value))}
          />
        ))}
      </div>
    </div>
  );
}
