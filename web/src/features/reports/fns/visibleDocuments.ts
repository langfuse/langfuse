import { type z } from "zod";
import { MAIN_REPORT_DOCUMENT, type ReportLayoutSchema } from "../schema";

export function visibleDocuments(layout: z.output<typeof ReportLayoutSchema>) {
  return layout.kind === "default" ? [MAIN_REPORT_DOCUMENT] : layout.documents;
}
