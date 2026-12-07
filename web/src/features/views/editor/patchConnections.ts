import { RESOURCE_CATALOG } from "../data/resources";
import {
  acceptsDataInput,
  type ViewPage,
} from "@/src/features/views/definition/schema";
import { findBlock, updateBlock, updateNode } from "./editDefinition";

export type PatchConnection = {
  sourceId: string;
  targetId: string;
  port: "input" | "left" | "right" | "filters";
};

export function connectionError(
  page: ViewPage,
  cable: PatchConnection,
): string | undefined {
  if (cable.port === "filters") {
    const source = cable.sourceId.startsWith("block:")
      ? findBlock(page, cable.sourceId.slice(6))?.block
      : undefined;
    if (source?.kind !== "filter")
      return "A filters input needs a filter widget output.";
    const target = cable.targetId.startsWith("block:")
      ? findBlock(page, cable.targetId.slice(6))?.block
      : page.requests.find((item) => item.id === cable.targetId);
    if (
      target?.kind === "resource" &&
      !RESOURCE_CATALOG[target.resource].supportsFilters
    )
      return "This project API does not accept connected filters.";
    return target &&
      (target.kind === "metrics" ||
        target.kind === "observations" ||
        target.kind === "sample" ||
        target.kind === "resource" ||
        target.kind === "eventsTable")
      ? undefined
      : "Choose a request's filters input.";
  }
  const request = page.requests.some((item) => item.id === cable.sourceId);
  const sourceIndex = page.transforms.findIndex(
    (item) => item.id === cable.sourceId,
  );
  if (!request && sourceIndex < 0)
    return "A rows input needs an API request or transform output.";
  if (cable.targetId.startsWith("block:")) {
    const block = findBlock(page, cable.targetId.slice(6))?.block;
    return block && acceptsDataInput(block) && cable.port === "input"
      ? undefined
      : "This widget does not accept a rows cable.";
  }
  const targetIndex = page.transforms.findIndex(
    (item) => item.id === cable.targetId,
  );
  const target = page.transforms[targetIndex];
  if (!target) return "Choose a widget or transform rows input.";
  if (!request && sourceIndex >= targetIndex)
    return "Transforms can read requests and earlier transforms only.";
  if (target.kind === "join" ? cable.port === "input" : cable.port !== "input")
    return "Choose a compatible input socket.";
  return undefined;
}

export function connectPatch(page: ViewPage, cable: PatchConnection): ViewPage {
  if (connectionError(page, cable)) return page;
  if (cable.port === "filters") {
    const filterSource = cable.sourceId.slice(6);
    if (cable.targetId.startsWith("block:"))
      return updateBlock(page, cable.targetId.slice(6), (block) =>
        block.kind === "eventsTable" ? { ...block, filterSource } : block,
      );
    return updateNode(page, cable.targetId, {
      request: (request) =>
        request.kind !== "trace" ? { ...request, filterSource } : request,
    });
  }
  if (cable.targetId.startsWith("block:"))
    return updateBlock(page, cable.targetId.slice(6), (block) => {
      if (block.kind === "markdown")
        return {
          ...block,
          input: cable.sourceId,
          content: block.content.trim()
            ? block.content
            : "Rows: {{rows.length}}",
        };
      return "input" in block ? { ...block, input: cable.sourceId } : block;
    });
  return updateNode(page, cable.targetId, {
    transform: (transform) => {
      if (
        transform.kind === "join" &&
        (cable.port === "left" || cable.port === "right")
      )
        return { ...transform, [cable.port]: cable.sourceId };
      return transform.kind === "compute"
        ? { ...transform, input: cable.sourceId }
        : transform;
    },
  });
}

export function disconnectPatch(
  page: ViewPage,
  cable: PatchConnection,
): ViewPage {
  if (cable.port === "filters") {
    if (cable.targetId.startsWith("block:"))
      return updateBlock(page, cable.targetId.slice(6), (block) =>
        block.kind === "eventsTable"
          ? { ...block, filterSource: undefined }
          : block,
      );
    return updateNode(page, cable.targetId, {
      request: (request) =>
        request.kind !== "trace"
          ? { ...request, filterSource: undefined }
          : request,
    });
  }
  if (cable.targetId.startsWith("block:"))
    return updateBlock(page, cable.targetId.slice(6), (block) => {
      if (block.kind === "markdown") return { ...block, input: undefined };
      return "input" in block ? { ...block, input: "" } : block;
    });
  return updateNode(page, cable.targetId, {
    transform: (transform) => {
      if (
        transform.kind === "join" &&
        (cable.port === "left" || cable.port === "right")
      )
        return { ...transform, [cable.port]: "" };
      return transform.kind === "compute"
        ? { ...transform, input: "" }
        : transform;
    },
  });
}
