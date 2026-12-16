import { decodeReportBlockLine } from "../../../../../fns/decodeReportBlockLine";
import { collectReportBlockLinkHrefs } from "../../../../../fns/collectReportBlockLinkHrefs";
import {
  parseReportLink,
  type ReportLinkContext,
} from "../../../../../fns/parseReportLink";
import { StoredReportBlockSchema } from "../../../../../schema";
import { assertUnreachable } from "@/src/utils/types";

const MAX_ENTITY_LINKS_PER_TYPE = 50;

export function extractDocumentEntityRefs(
  jsonl: string,
  context: ReportLinkContext,
) {
  const traceIds = new Set<string>();
  const observations = new Map<
    string,
    { observationId: string; traceId: string }
  >();
  const skillRefs = new Set<string>();

  for (const line of jsonl.split("\n")) {
    const decoded = decodeReportBlockLine(line);
    if (decoded.kind !== "decoded") continue;
    const parsedBlock = StoredReportBlockSchema.safeParse(decoded.value);
    if (!parsedBlock.success) continue;

    for (const { href } of collectReportBlockLinkHrefs([parsedBlock.data])) {
      const link = parseReportLink(href, context);
      if (link.kind === "trace") {
        if (traceIds.size < MAX_ENTITY_LINKS_PER_TYPE) {
          traceIds.add(link.traceId);
        }
      } else if (link.kind === "observation") {
        if (observations.size < MAX_ENTITY_LINKS_PER_TYPE) {
          observations.set(link.observationId, {
            observationId: link.observationId,
            traceId: link.traceId,
          });
        }
      } else if (link.kind === "skill") {
        if (skillRefs.size < MAX_ENTITY_LINKS_PER_TYPE) {
          skillRefs.add(link.skillRef);
        }
      } else if (
        link.kind === "document" ||
        link.kind === "session" ||
        link.kind === "prompt" ||
        link.kind === "external" ||
        link.kind === "unsafe"
      ) {
        continue;
      } else {
        assertUnreachable(link);
      }
    }
  }

  return {
    traceIds: Array.from(traceIds),
    observations: Array.from(observations.values()),
    skillRefs: Array.from(skillRefs),
  };
}
