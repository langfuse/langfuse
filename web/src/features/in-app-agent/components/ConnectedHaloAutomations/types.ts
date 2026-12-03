import { type RouterOutputs } from "@/src/utils/api";

export type HaloAutomation =
  RouterOutputs["inAppAgent"]["automations"]["list"][number];

export type HaloAutomationRun =
  RouterOutputs["inAppAgent"]["automations"]["history"]["runs"][number];
