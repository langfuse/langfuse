import { Form } from "@/src/components/design-system/Form/Form";
import { RadioCardGroup } from "@/src/components/design-system/RadioCardGroup/RadioCardGroup";
import {
  ACCESS_LABELS,
  applyPreset,
  type Levels,
  matchingPreset,
} from "@/src/features/oauth/components/permissionLevels";
import { type PermissionGroup } from "@/src/features/oauth/scopes";

const ACCESS_OPTIONS = [
  { value: "read", label: ACCESS_LABELS.read },
  { value: "write", label: ACCESS_LABELS.write },
] as const;

const ACCESS_DESCRIPTIONS = {
  read: "It can look at your data but not change it.",
  write: "It can also create, change and delete data.",
  custom: "Custom access, as set per resource below.",
};

/** AccessPicker sets every resource to read-only or read-write at once. */
export function AccessPicker({
  groups,
  levels,
  onLevelsChange,
}: {
  groups: PermissionGroup[];
  levels: Levels;
  onLevelsChange: (levels: Levels) => void;
}) {
  const preset = matchingPreset(groups, levels);
  const access = preset === "none" ? null : preset;
  return (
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
  );
}
