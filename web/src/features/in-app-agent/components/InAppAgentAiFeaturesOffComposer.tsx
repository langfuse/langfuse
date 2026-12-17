import { SendHorizontal } from "@langfuse/icons";
import { HaloMark } from "@langfuse/icons/brand";

import { IconButton } from "@/src/components/design-system/IconButton/IconButton";
import { InfoHint } from "@/src/components/design-system/InfoHint/InfoHint";
import { InlineButton } from "@/src/components/design-system/InlineButton/InlineButton";
import { Input } from "@/src/components/design-system/fields/Input/Input";

/** A Halo prompt field that cannot be used: org AI features are off. Sends nothing. */
export function InAppAgentAiFeaturesOffComposer({
  label,
  submitLabel,
  onOpenSettings,
}: {
  /** Accessible name and placeholder of the disabled field. */
  label: string;
  /** Accessible name of the disabled send button. */
  submitLabel: string;
  /** Given when the viewer may turn AI features on in organization settings. */
  onOpenSettings?: () => void;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center gap-1">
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
      </div>
      <div className="text-muted-foreground flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs">
        {onOpenSettings ? (
          <>
            <span>AI features are disabled for this organization.</span>
            <InlineButton
              text="Enable in organization settings"
              onClick={onOpenSettings}
            />
          </>
        ) : (
          <span>
            AI features are disabled by an organization admin. Ask an admin to
            enable them.
          </span>
        )}
        <InfoHint
          label="Use the Langfuse MCP server instead"
          content="You can also create dashboards and widgets from your own coding agent through the Langfuse MCP server."
        />
      </div>
    </div>
  );
}
