/* oxlint-disable no-implicit-coercion -- baseline before rule enablement */
import { useRouter } from "next/router";
import { AnnotationQueuesTable } from "@/src/features/annotation-queues/components/AnnotationQueuesTable";
import { useHasProjectAccess } from "@/src/features/rbac/utils/checkProjectAccess";
import { RoleLockedPage } from "@/src/features/rbac/components/RoleLockedPage";
import Page from "@/src/components/layouts/Page";
import { AnnotationQueuesOnboarding } from "@/src/components/onboarding/AnnotationQueuesOnboarding";
import { api } from "@/src/utils/api";
import { LockedActionButton } from "@/src/features/plan-locks/components/LockedActionButton/LockedActionButton";
import { PlusIcon } from "@langfuse/icons";
import { ConnectedAnnotationQueueFormDialogController } from "@/src/features/annotation-queues/components/ConnectedAnnotationQueueFormDialogController";

export default function AnnotationQueues() {
  const router = useRouter();
  const projectId = router.query.projectId as string;
  const hasAccess = useHasProjectAccess({
    projectId: projectId,
    scope: "annotationQueues:read",
  });
  const canCreateQueues = useHasProjectAccess({
    projectId,
    scope: "annotationQueues:CUD",
  });
  const queueCount = api.annotationQueues.count.useQuery(
    { projectId },
    { enabled: !!projectId && canCreateQueues },
  );

  // Check if the user has any annotation queues
  const { data: hasAnyQueue, isLoading } = api.annotationQueues.hasAny.useQuery(
    { projectId },
    {
      enabled: !!projectId,
      trpc: {
        context: {
          skipBatch: true,
        },
      },
      refetchInterval: 10_000,
    },
  );

  const showOnboarding = !isLoading && !hasAnyQueue;

  if (!hasAccess) return <RoleLockedPage />;

  return (
    <ConnectedAnnotationQueueFormDialogController
      projectId={projectId}
      mode="create"
      onSuccess={() => undefined}
    >
      {({ disabled, openDialog }) => (
        <Page
          headerProps={{
            title: "Annotation Queues",
            help: {
              description:
                "Annotation queues are used to manage scoring workflows for your LLM projects. See docs to learn more.",
              href: "https://langfuse.com/docs/evaluation/evaluation-methods/annotation-queues",
            },
            actionButtonsRight: (
              <LockedActionButton
                lock="annotation-queues"
                hasAccess={!disabled}
                used={queueCount.data}
                showUsage
                onClick={openDialog}
                icon={<PlusIcon size="base" aria-hidden="true" />}
                variant="default"
              >
                <span className="ml-1 text-sm font-normal">New queue</span>
              </LockedActionButton>
            ),
          }}
          scrollable={showOnboarding}
        >
          {/* Show onboarding screen if user has no annotation queues */}
          {showOnboarding ? (
            <AnnotationQueuesOnboarding
              disabled={disabled}
              queueCount={queueCount.data}
              onClick={openDialog}
            />
          ) : (
            <AnnotationQueuesTable projectId={projectId} />
          )}
        </Page>
      )}
    </ConnectedAnnotationQueueFormDialogController>
  );
}
