import { type reportLayoutSchema } from "../schema";
import { assertUnreachable } from "@/src/utils/types";

type StoredReportLayout = ReturnType<typeof reportLayoutSchema.parse>;
type InboxLayout = Extract<StoredReportLayout, { kind: "inbox" }>;
type McpReportLayout =
  | Pick<
      Extract<StoredReportLayout, { kind: "default" }>,
      "kind" | "propertySchema"
    >
  | (Pick<InboxLayout, "kind" | "propertyDisplay" | "propertySchema"> & {
      documentIds: InboxLayout["documents"];
    });

export function formatReportLayout(
  layout: StoredReportLayout,
): McpReportLayout {
  switch (layout.kind) {
    case "default":
      return {
        kind: layout.kind,
        propertySchema: layout.propertySchema,
      };
    case "inbox":
      return {
        kind: layout.kind,
        documentIds: layout.documents,
        propertyDisplay: layout.propertyDisplay,
        propertySchema: layout.propertySchema,
      };
  }
  return assertUnreachable(layout);
}
