import { type ReactNode } from "react";
import { useHasProjectAccess } from "@/src/features/rbac/utils/checkProjectAccess";
import { TopicSetupFlowController } from "@/src/features/topics/TopicSetupFlowController";
import { useTopicSettings } from "@/src/features/topics/useTopicSettings";
import { api } from "@/src/utils/api";

/** The Topics setup dialog, opened in place by the control `children` draws. */
export function AgentTopicsSetup({
  projectId,
  children,
}: {
  projectId: string;
  children: (openSetup: () => void) => ReactNode;
}) {
  const facets = api.topics.facets.useQuery({ projectId });
  const canWrite = useHasProjectAccess({ projectId, scope: "topics:CUD" });
  const topics = useTopicSettings({
    projectId,
    canWrite,
    facets: facets.data ?? [],
    facetsReady: facets.isSuccess,
  });
  return (
    <TopicSetupFlowController
      projectId={projectId}
      canWrite={canWrite}
      settings={topics.configure.settings}
      onSaveSampling={topics.automaticProcessing.save}
    >
      {({ openSetup }) => children(openSetup)}
    </TopicSetupFlowController>
  );
}
