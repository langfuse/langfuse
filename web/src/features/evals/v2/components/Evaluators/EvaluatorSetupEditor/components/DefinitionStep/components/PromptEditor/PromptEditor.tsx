import { useEvaluatorPromptSample } from "@/src/features/evals/v2/hooks/useEvaluatorPromptSample";
import type { AbsoluteTimeRange } from "@/src/utils/date-range-utils";
import { PromptEditorContent } from "./PromptEditorContent";

export function PromptEditor({
  projectId,
  timeRange,
}: {
  projectId: string;
  timeRange: AbsoluteTimeRange | null;
}) {
  const sampleObject = useEvaluatorPromptSample({ projectId, timeRange });
  return <PromptEditorContent sampleObject={sampleObject} />;
}
