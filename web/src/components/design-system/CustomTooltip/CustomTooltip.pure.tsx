"use client";

import * as React from "react";
import { ControlledCustomTooltip } from "../ControlledCustomTooltip/ControlledCustomTooltip.pure";

function CustomTooltip(
  props: Pick<
    React.ComponentProps<typeof ControlledCustomTooltip>,
    | "children"
    | "content"
    | "delay"
    | "enabled"
    | "hideWhenDetached"
    | "hoverableContent"
    | "placement"
    | "padding"
    | "overflow"
    | "width"
  >,
) {
  const [open, setOpen] = React.useState(false);
  return (
    <ControlledCustomTooltip {...props} open={open} onOpenChange={setOpen} />
  );
}

export { CustomTooltip };
