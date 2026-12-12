import { type Prisma } from "@langfuse/shared/src/db";

export function encodeReportBlocks(blocks: Prisma.JsonValue): string {
  if (!Array.isArray(blocks)) throw new Error("Expected a report block array.");
  return blocks.map((block) => JSON.stringify(block)).join("\n");
}
