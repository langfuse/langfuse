import { getCapabilityState } from "@/src/features/model-registry/capabilityState";
import {
  CAPABILITY_LABELS,
  type CapabilityKey,
  type RegistryConnectionStatus,
  type RegistryModelRow,
} from "@/src/features/model-registry/validation";

const CONNECTION_NOTES: Record<RegistryConnectionStatus, string[]> = {
  available: [],
  model_not_listed: ["model not listed"],
  no_connection: ["no connection"],
};

/**
 * The text of one entry in a registry model picker. A note says when the entry cannot run (no
 * connection, or a connection that does not list the model) or is marked as not supporting a
 * capability the caller needs. A capability
 * nobody filled in is unknown and gets no note. Entries are never hidden for a capability.
 */
export function getRegistryModelOptionLabel(
  model: Pick<
    RegistryModelRow,
    "displayName" | "provider" | "connection" | "capabilities"
  >,
  requiredCapability?: CapabilityKey,
): string {
  const notes = [
    model.provider,
    ...CONNECTION_NOTES[model.connection],
    ...(requiredCapability &&
    getCapabilityState(model.capabilities, requiredCapability) === "unsupported"
      ? [`${CAPABILITY_LABELS[requiredCapability]} not supported`]
      : []),
  ];
  return `${model.displayName} (${notes.join(", ")})`;
}
