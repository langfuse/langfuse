import { assertUnreachable } from "@/src/utils/types";

export type ReportCtaPromptContext = {
  reportId: string;
  reportTitle: string;
  documentId: string;
  revision: number;
  reportUrl: string;
};

export function buildReportCtaPrompt(params: {
  kind: "halo" | "coding_agent";
  prompt: string;
  context: ReportCtaPromptContext;
}): string {
  const { kind, prompt, context } = params;
  if (kind === "halo") {
    return `${prompt}\n\nSource report: "${context.reportTitle}" (reportId: ${context.reportId}, documentId: ${context.documentId}, revision: ${context.revision}, ${context.reportUrl}). Use getReport or getReportDocument if you need more context.`;
  }
  if (kind === "coding_agent") {
    return `${prompt}\n\nReference: Langfuse report "${context.reportTitle}" — ${context.reportUrl}`;
  }
  return assertUnreachable(kind);
}
