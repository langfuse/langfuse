import {
  CAPABILITY_KEYS,
  type CapabilityKey,
  type RegistryModelRow,
} from "@/src/features/model-registry/validation";

/**
 * A capability is declared or not. A key that is missing from a registry entry's capabilities
 * means nobody said, which is not the same as the model lacking it: only an explicit `false` is
 * "not supported". Imported entries have no capabilities at all, so they are all unknown.
 */
export const CAPABILITY_STATES = [
  "unknown",
  "supported",
  "unsupported",
] as const;
export type CapabilityState = (typeof CAPABILITY_STATES)[number];

type Capabilities = RegistryModelRow["capabilities"];

export function getCapabilityState(
  capabilities: Capabilities,
  key: CapabilityKey,
): CapabilityState {
  const value = capabilities[key];
  if (value === undefined) return "unknown";
  return value ? "supported" : "unsupported";
}

export function capabilitiesFromStates(
  states: Record<CapabilityKey, CapabilityState>,
): Capabilities {
  const capabilities: Capabilities = {};
  for (const key of CAPABILITY_KEYS) {
    if (states[key] !== "unknown") {
      capabilities[key] = states[key] === "supported";
    }
  }
  return capabilities;
}
