import { SendHorizontal } from "@langfuse/icons";
import { HaloMark } from "@langfuse/icons/brand";

import { IconButton } from "@/src/components/design-system/IconButton/IconButton";
import { Input } from "@/src/components/design-system/fields/Input/Input";
import { type AiFeaturesEntryPoint } from "@/src/features/ai-features/components/EnableAiFeaturesDialog";
import { AiFeaturesOffHint } from "@/src/features/ai-features/components/AiFeaturesOffHint";

/** A Halo prompt field that cannot be used: org AI features are off. Sends nothing. */
export function InAppAgentAiFeaturesOffComposer({
  label,
  submitLabel,
  organizationId,
  entryPoint,
}: {
  /** Accessible name and placeholder of the disabled field. */
  label: string;
  /** Accessible name of the disabled send button. */
  submitLabel: string;
  organizationId: string | undefined;
  entryPoint: AiFeaturesEntryPoint;
}) {
  return (
    <AiFeaturesOffHint
      organizationId={organizationId}
      entryPoint={entryPoint}
      label={label}
      layout="block"
    >
      <div className="min-w-0 flex-1">
        <Input
          disabled
          aria-label={label}
          placeholder={label}
          prefix={{ icon: HaloMark, appearance: "inline" }}
        />
      </div>
      <IconButton
        variant="plain"
        icon={SendHorizontal}
        label={submitLabel}
        disabled
      />
    </AiFeaturesOffHint>
  );
}
