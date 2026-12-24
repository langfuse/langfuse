import { CornerDownLeft } from "@langfuse/icons";
import { type ComponentProps } from "react";

import { IconButton } from "@/src/components/design-system/IconButton/IconButton";

/** Halo's send control, the same on Home and in the window. Enter sends too. */
export function InAppAgentAskButton(
  props: Pick<
    ComponentProps<typeof IconButton>,
    "disabled" | "onClick" | "type"
  >,
) {
  return (
    <IconButton
      icon={CornerDownLeft}
      label="Ask Halo (↵)"
      variant="secondary"
      {...props}
    />
  );
}
