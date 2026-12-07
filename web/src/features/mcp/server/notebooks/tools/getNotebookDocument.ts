import { prisma } from "@langfuse/shared/src/db";
import { z } from "zod";
import { decodeNotebookBlockLine } from "@/src/features/notebooks/fns/decodeNotebookBlockLine";
import {
  notebookDocumentId,
  notebookVersion,
} from "@/src/features/notebooks/schema";
import { defineHaloOnlyTool } from "../../../core/define-halo-only-tool";
import { UserInputError } from "../../../core/errors";

const MAX_BLOCK_BYTES = 24_000;
const lineNumber = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const schema = z.strictObject({
  notebookId: notebookDocumentId,
  documentId: notebookDocumentId,
  revision: notebookVersion.optional(),
  blockId: notebookDocumentId.optional(),
  startLine: lineNumber.optional(),
  endLine: lineNumber.optional(),
  afterBlockId: notebookDocumentId.optional(),
  beforeBlockId: notebookDocumentId.optional(),
  limit: z.number().int().min(1).max(25).optional(),
});

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function findBlock(
  value: unknown,
  id: string,
): Record<string, unknown> | undefined {
  if (!isObject(value)) return;
  if (value.id === id) return value;
  if (
    value.schema === "row@1" &&
    isObject(value.props) &&
    Array.isArray(value.props.children)
  ) {
    for (const child of value.props.children) {
      const match = findBlock(child, id);
      if (match) return match;
    }
  }
}

export const [getNotebookDocumentTool, handleGetNotebookDocument] =
  defineHaloOnlyTool({
    name: "getNotebookDocument",
    description:
      "Read a bounded slice of one notebook document. Pin revision from getNotebook or the previous read. Use exactly one selector: blockId (one block, including nested blocks), startLine/endLine (inclusive, 1-based JSONL lines), or afterBlockId/beforeBlockId (exclusive, top-level boundaries; either may be omitted). Without a selector, read the first 10 lines. Use nextStartLine and endLine with the same revision for the next page. Large items may be omitted with an explicit marker.",
    action: "notebooks:read",
    baseSchema: schema,
    inputSchema: schema,
    annotations: { readOnlyHint: true },
    handler: async (input, { projectId, userId }) => {
      const {
        notebookId,
        documentId,
        revision,
        blockId,
        startLine,
        endLine,
        afterBlockId,
        beforeBlockId,
        limit = 10,
      } = input;
      const lineRange = startLine !== undefined || endLine !== undefined;
      const blockRange =
        afterBlockId !== undefined || beforeBlockId !== undefined;
      if (
        (lineRange && blockRange) ||
        (blockId && (lineRange || blockRange || input.limit !== undefined))
      ) {
        throw new UserInputError(
          "Choose a block ID, a line range, or block boundaries.",
        );
      }
      if (
        startLine !== undefined &&
        endLine !== undefined &&
        startLine > endLine
      ) {
        throw new UserInputError("startLine must not be greater than endLine.");
      }

      const snapshot = await prisma.notebookRevision.findFirst({
        where: {
          notebookId,
          ...(revision !== undefined && { number: revision }),
          notebook: { projectId, ownerId: userId },
        },
        orderBy: { number: "desc" },
        select: {
          number: true,
          documents: {
            where: { documentId },
            select: { title: true, properties: true, jsonl: true },
          },
        },
      });
      if (!snapshot)
        throw new UserInputError("Notebook or revision not found.");
      const [document] = snapshot.documents;
      if (!document)
        throw new UserInputError("Document not found in this revision.");

      const lines = document.jsonl.split("\n");
      if (lines.at(-1) === "") lines.pop();
      const metadata = {
        notebookId,
        documentId,
        revision: snapshot.number,
        title: document.title,
        totalLines: lines.length,
        ...(Buffer.byteLength(JSON.stringify(document.properties)) <= 4096
          ? { properties: document.properties }
          : { propertiesOmitted: true }),
      };
      const readLine = (index: number): unknown => {
        const decoded = decodeNotebookBlockLine(lines[index]!);
        if (decoded.kind === "invalid") {
          throw new UserInputError(`Invalid JSONL on line ${index + 1}.`);
        }
        return decoded.kind === "decoded" ? decoded.value : null;
      };

      if (blockId) {
        for (let index = 0; index < lines.length; index++) {
          const block = findBlock(readLine(index), blockId);
          if (!block) continue;
          if (Buffer.byteLength(JSON.stringify(block)) > MAX_BLOCK_BYTES) {
            throw new UserInputError(
              "This block exceeds the read limit. If it is a row, request a child block by ID.",
            );
          }
          return { ...metadata, line: index + 1, block };
        }
        throw new UserInputError(`Block '${blockId}' not found.`);
      }

      const findBoundary = (id: string) => {
        const index = lines.findIndex((_, index) => {
          const block = readLine(index);
          return isObject(block) && block.id === id;
        });
        if (index === -1)
          throw new UserInputError(`Top-level block '${id}' not found.`);
        return index;
      };
      const start = afterBlockId
        ? findBoundary(afterBlockId) + 1
        : (startLine ?? 1) - 1;
      const end = beforeBlockId
        ? findBoundary(beforeBlockId)
        : Math.min(endLine ?? lines.length, lines.length);
      if (blockRange && start > end) {
        throw new UserInputError("afterBlockId must precede beforeBlockId.");
      }

      const items = [];
      let bytes = 0;
      let index = start;
      for (; index < end && items.length < limit; index++) {
        const block = readLine(index);
        const line = index + 1;
        const item = { line, block };
        const size = Buffer.byteLength(JSON.stringify(item)) + 1;
        if (size > MAX_BLOCK_BYTES) {
          const omitted = {
            line,
            blockId:
              isObject(block) && typeof block.id === "string"
                ? block.id.slice(0, 128)
                : undefined,
            omitted: "Block exceeds the read limit.",
          };
          const omittedSize = Buffer.byteLength(JSON.stringify(omitted)) + 1;
          if (bytes + omittedSize > MAX_BLOCK_BYTES) break;
          items.push(omitted);
          bytes += omittedSize;
          continue;
        }
        if (bytes + size > MAX_BLOCK_BYTES) break;
        items.push(item);
        bytes += size;
      }
      return {
        ...metadata,
        items,
        endLine: end,
        nextStartLine: index < end ? index + 1 : null,
      };
    },
  });
