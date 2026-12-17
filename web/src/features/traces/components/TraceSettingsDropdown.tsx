/**
 * TraceSettingsDropdown - View preferences dropdown component
 *
 * Provides toggles for:
 * - Show Comments
 * - Show Scores
 * - Show Duration
 * - Show Cost/Tokens
 * - Collapse System Prompts
 * - Minimum Observation Level filter
 *
 * All preferences are managed via ViewPreferencesContext and persisted to localStorage.
 */

import { Settings2 } from "@langfuse/icons";

import { DropdownMenu } from "@/src/components/design-system/DropdownMenu/DropdownMenu";
import { Button } from "@/src/components/ui/button";
import { useTraceViewOptionsMenuItems } from "@/src/features/traces/hooks/useTraceViewOptionsMenuItems";

export function TraceSettingsDropdown() {
  const items = useTraceViewOptionsMenuItems();

  return (
    <DropdownMenu
      ariaLabel="View options"
      placement="bottom"
      width="wide"
      items={items}
    >
      {({ getTriggerProps }) => (
        <Button
          {...getTriggerProps()}
          variant="ghost"
          size="icon"
          title="View options"
          aria-label="View options"
          className="h-7 w-7"
        >
          <Settings2 size="base" color="default" />
        </Button>
      )}
    </DropdownMenu>
  );
}
