import { useSession } from "next-auth/react";

import { useCanViewTraceTranscriptsEvals } from "@/src/features/evals/transcriptEvalsAccess";
import { evaluatorToEvaluatorSetupDraft } from "@/src/features/evals/v2/fns/templateGallery/evaluatorToEvaluatorSetupDraft";
import { managedEvaluatorTemplateService } from "@/src/features/evals/v2/fns/templateGallery/managedEvaluatorTemplateService";
import { managedTemplateToEvaluatorSetupDraft } from "@/src/features/evals/v2/fns/templateGallery/managedTemplateToEvaluatorSetupDraft";
import { api } from "@/src/utils/api";

export function useEvalTemplate({
  projectId,
  templateKey,
  evaluatorId,
  enabled,
}: {
  projectId: string;
  templateKey: string | null;
  evaluatorId: string | null;
  enabled: boolean;
}) {
  const session = useSession();
  const traceEvalsAvailable = useCanViewTraceTranscriptsEvals(projectId);
  const projectEvaluator = api.evalsV2.get.useQuery(
    { projectId, evaluatorId: evaluatorId ?? "" },
    { enabled: enabled && Boolean(projectId && evaluatorId) },
  );
  const rawManagedTemplate = templateKey
    ? managedEvaluatorTemplateService.get(templateKey, {
        includeTraceOnly: true,
      })
    : null;
  // Wait on a cold session load so trace-default templates do not freeze an
  // Observations draft or flash not-found before trace-eval access resolves,
  // while keeping the setup form mounted during `session.update()` rechecks
  // that retain data.
  const waitingForTraceAccess = Boolean(
    rawManagedTemplate?.target === "trace" &&
    session.status === "loading" &&
    !session.data,
  );
  const managedTemplate = templateKey
    ? managedEvaluatorTemplateService.get(templateKey, {
        includeTraceOnly: traceEvalsAvailable,
      })
    : null;
  const draft = (() => {
    if (managedTemplate) {
      return managedTemplateToEvaluatorSetupDraft(managedTemplate, {
        traceEvalsAvailable,
      });
    }
    if (projectEvaluator.data) {
      return evaluatorToEvaluatorSetupDraft(projectEvaluator.data);
    }
    return null;
  })();

  return {
    draft:
      evaluatorId && draft ? { ...draft, name: `${draft.name} copy` } : draft,
    isPending:
      Boolean(evaluatorId && projectEvaluator.isPending) ||
      waitingForTraceAccess,
    isNotFound: Boolean(
      !waitingForTraceAccess &&
      ((templateKey && !managedTemplate) ||
        (evaluatorId && (!projectEvaluator.data || !draft))),
    ),
  };
}
