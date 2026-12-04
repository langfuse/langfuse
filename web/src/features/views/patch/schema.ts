import { z } from "zod";
import { PATCH_LIMITS } from "./limits";
import {
  nodeParams,
  nodeRegistry,
  nodeTypes,
  portsCompatible,
  type NodeType,
} from "./registry";

const idSchema = z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,63}$/);

export type PatchNode = {
  [T in NodeType]: {
    id: string;
    type: T;
    x: number;
    y: number;
    params: z.infer<(typeof nodeParams)[T]>;
  };
}[NodeType];

const nodeOptions = nodeTypes.map((type) =>
  z
    .object({
      id: idSchema,
      type: z.literal(type),
      x: z.number().min(-10_000).max(10_000),
      y: z.number().min(-10_000).max(10_000),
      params: nodeParams[type],
    })
    .strict(),
);

const nodeSchema = z.union(
  nodeOptions as unknown as [
    (typeof nodeOptions)[number],
    ...(typeof nodeOptions)[number][],
  ],
);

const connectionSchema = z
  .object({
    id: idSchema,
    fromNode: idSchema,
    fromOutlet: z.string().min(1).max(40),
    toNode: idSchema,
    toInlet: z.string().min(1).max(40),
  })
  .strict();

const patchSchema = z
  .object({
    version: z.literal(1),
    nodes: z.array(nodeSchema).max(PATCH_LIMITS.maxNodes),
    connections: z.array(connectionSchema).max(PATCH_LIMITS.maxConnections),
  })
  .strict();

export type Patch = {
  version: 1;
  nodes: PatchNode[];
  connections: PatchConnection[];
};
type PatchConnection = z.infer<typeof connectionSchema>;

export type PatchParse =
  | { ok: true; patch: Patch }
  | { ok: false; error: string };

export function parsePatch(input: unknown): PatchParse {
  const encoded = JSON.stringify(input);
  if (encoded === undefined || encoded.length > PATCH_LIMITS.maxBytes) {
    return { ok: false, error: "Patch is too large" };
  }
  const parsed = patchSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error: parsed.error.issues[0]?.message ?? "Invalid patch",
    };
  }
  const patch = parsed.data as Patch;
  const ids = new Set<string>();
  for (const node of patch.nodes) {
    if (ids.has(node.id))
      return { ok: false, error: `Duplicate node ${node.id}` };
    ids.add(node.id);
  }
  if (patch.nodes.filter((node) => node.type === "router").length > 1) {
    return { ok: false, error: "A patch can contain one router" };
  }
  const connectionIds = new Set<string>();
  const usedInlets = new Set<string>();
  const nodesById = new Map(patch.nodes.map((node) => [node.id, node]));
  for (const connection of patch.connections) {
    if (connectionIds.has(connection.id)) {
      return { ok: false, error: `Duplicate connection ${connection.id}` };
    }
    connectionIds.add(connection.id);
    const source = nodesById.get(connection.fromNode);
    const target = nodesById.get(connection.toNode);
    if (!source || !target)
      return { ok: false, error: "Connection is missing a node" };
    const outlet = nodeRegistry[source.type].outlets.find(
      (port) => port.name === connection.fromOutlet,
    );
    const inlet = nodeRegistry[target.type].inlets.find(
      (port) => port.name === connection.toInlet,
    );
    if (!outlet || !inlet)
      return { ok: false, error: "Connection uses an unknown port" };
    if (!portsCompatible(outlet.type, inlet.type)) {
      return { ok: false, error: "Connection joins incompatible ports" };
    }
    const inletKey = `${connection.toNode}.${connection.toInlet}`;
    if (usedInlets.has(inletKey)) {
      return { ok: false, error: `Inlet ${inletKey} already has a wire` };
    }
    usedInlets.add(inletKey);
  }
  if (hasCycle(patch)) return { ok: false, error: "Patch contains a cycle" };
  return { ok: true, patch };
}

function hasCycle(patch: Patch) {
  const outgoing = new Map<string, string[]>();
  for (const node of patch.nodes) outgoing.set(node.id, []);
  for (const connection of patch.connections) {
    outgoing.get(connection.fromNode)?.push(connection.toNode);
  }
  const color = new Map<string, 0 | 1 | 2>();
  const visit = (id: string): boolean => {
    const state = color.get(id) ?? 0;
    if (state === 1) return true;
    if (state === 2) return false;
    color.set(id, 1);
    for (const next of outgoing.get(id) ?? []) {
      if (visit(next)) return true;
    }
    color.set(id, 2);
    return false;
  };
  return patch.nodes.some((node) => visit(node.id));
}
