import { z } from "zod";
import { safeJsonParse } from "@langfuse/shared";
import { unwrapMcpTextResult } from "@/src/features/in-app-agent/components/tool-payload-renderers";
import type { InAppAgentToolCallContent } from "@/src/features/in-app-agent/components/utils/utils";

const REPORT_PATH_PATTERN = /^\/project\/[^/?#]+\/reports\/[^/?#]+$/;

const ReportLinkResultSchema = z.object({
  reportId: z.string().trim().min(1),
  url: z
    .string()
    .trim()
    .refine((value) => REPORT_PATH_PATTERN.test(value)),
  title: z.string().trim().min(1).optional(),
});

const ReportLinkArgsSchema = z.object({
  title: z.string().trim().min(1),
});

export type InAppAgentReportLink = {
  reportId: string;
  title: string;
  url: string;
};

export function readReportLinkFromToolCall(
  tool: Pick<InAppAgentToolCallContent, "args" | "result">,
):
  | (Pick<InAppAgentReportLink, "reportId" | "url"> & { title?: string })
  | null {
  if (!tool.result) {
    return null;
  }

  const parsedResult = ReportLinkResultSchema.safeParse(
    unwrapMcpTextResult(safeJsonParse(tool.result)),
  );
  if (!parsedResult.success) {
    return null;
  }

  const argsTitle = parsedResult.data.title
    ? undefined
    : ReportLinkArgsSchema.safeParse(safeJsonParse(tool.args)).data?.title;

  return {
    reportId: parsedResult.data.reportId,
    url: parsedResult.data.url,
    ...((parsedResult.data.title ?? argsTitle)
      ? { title: parsedResult.data.title ?? argsTitle }
      : {}),
  };
}
