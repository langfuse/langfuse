import { useEvaluatorPromptSample } from "@/src/features/evals/v2/hooks/useEvaluatorPromptSample";
import { PromptEditorContent } from "./PromptEditorContent";

export function PromptEditor({ projectId }: { projectId: string }) {
  const sampleObject = useEvaluatorPromptSample(projectId);
  return <PromptEditorContent sampleObject={sampleObject} />;
}
