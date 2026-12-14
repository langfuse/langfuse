import type { ComponentProps } from "react";

import type { Stepper } from "@/src/components/design-system/Stepper/Stepper";
import { env } from "@/src/env.mjs";
import type { ProjectKeys, TracingSetupProps } from "../types";

type Description = ComponentProps<typeof Stepper>["description"];

/** keysStepDescription is the line under the keys step's title: which key gets made, and once it exists, that its secret shows only now. */
export function keysStepDescription(
  keys: ProjectKeys,
  keyHint: TracingSetupProps["keyHint"],
  manageKeysHref: string,
): Description {
  if (keys.status === "none" || keys.status === "creating")
    return keyHint.sentence;
  if (keys.status !== "ready") return undefined;
  return [
    { type: "strong", text: `${keyHint.roleName} key ready.` },
    {
      type: "text",
      text: " You can see its secret only now, so copy it before you leave. New keys are in ",
    },
    // A plain link, not the router's, so the base path is added here.
    {
      type: "link",
      text: "Manage API keys",
      href: `${env.NEXT_PUBLIC_BASE_PATH ?? ""}${manageKeysHref}`,
    },
    { type: "text", text: "." },
  ];
}
