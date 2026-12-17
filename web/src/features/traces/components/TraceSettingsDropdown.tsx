/* oxlint-disable typescript/no-deprecated -- Retained for legacy dropdown compatibility. */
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
import { Button } from "@/src/components/ui/button";
import { DropdownMenuController } from "@/src/components/ui/dropdown-menu";
import { TraceViewOptionsMenuItems } from "@/src/features/traces/components/TraceViewOptionsMenuItems";

export function TraceSettingsDropdown() {
  return (
    <DropdownMenuController
      align="center"
      renderMenu={() => (
        <div className="w-64 space-y-0 space-x-0 p-0 px-0">
          <TraceViewOptionsMenuItems />
        </div>
      )}
    >
      {({ Trigger }) => (
        <Trigger asChild>
          <Button
            variant="ghost"
            size="icon"
            title="View Options"
            className="h-7 w-7"
          >
            <Settings2 size="base" color="default" />
          </Button>
        </Trigger>
      )}
    </DropdownMenuController>
  );
}
