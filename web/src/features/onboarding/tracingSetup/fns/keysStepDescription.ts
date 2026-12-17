import type { ComponentProps } from "react";

import type { Stepper } from "@/src/components/design-system/Stepper/Stepper";
import type { ProjectKeys, ReadyTracingSetupProps } from "../types";

type Description = ComponentProps<typeof Stepper>["description"];

/** keysStepDescription is the line under the keys step's title: which key gets made, and once it exists, that its secret shows only once. */
export function keysStepDescription(
  keys: ProjectKeys,
  keyHint: ReadyTracingSetupProps["keyHint"],
): Description {
  if (keys.status === "none" || keys.status === "creating")
    return keyHint.sentence;
  if (keys.status !== "ready") return undefined;
  return "Copy these keys before leaving this page. The secret is shown only once.";
}
