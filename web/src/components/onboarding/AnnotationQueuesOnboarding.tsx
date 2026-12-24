import {
  SplashScreen,
  type ValueProposition,
} from "@/src/components/ui/SplashScreen";
import {
  ClipboardCheck,
  Users,
  BarChart4,
  GitMerge,
  PlusIcon,
} from "@langfuse/icons";
import { LockedActionButton } from "@/src/features/plan-locks/components/LockedActionButton/LockedActionButton";
import { ConnectedCreateProjectMemberDialogController } from "@/src/features/rbac/components/ConnectedCreateProjectMemberDialogController";

export function AnnotationQueuesOnboarding({
  disabled,
  queueCount,
  onClick,
}: {
  disabled: { reason: string } | undefined;
  /** The project's queues, against its plan's limit; undefined while loading. */
  queueCount: number | undefined;
  onClick: () => void;
}) {
  const getValuePropositions = (
    openInviteDialog: ((opener: HTMLElement) => void) | undefined,
  ): ValueProposition[] => [
    {
      title: "Manage scoring workflows",
      description:
        "Create and manage annotation queues to streamline your scoring workflows",
      icon: ClipboardCheck,
    },
    {
      title: "Collaborate with annotators",
      description:
        "Invite team members to annotate and evaluate your LLM outputs.",
      action: openInviteDialog && {
        label: "Invite teammates",
        onClick: (event) => openInviteDialog(event.currentTarget),
      },
      icon: Users,
    },
    {
      title: "Track annotation metrics",
      description:
        "Monitor annotation progress and quality metrics across your team",
      icon: BarChart4,
    },
    {
      title: "Baseline evaluation efforts",
      description:
        "Use annotation data as a baseline to evaluate your other evaluation metrics",
      icon: GitMerge,
    },
  ];

  return (
    <ConnectedCreateProjectMemberDialogController surface="annotation_queues_empty_state">
      {({ hasAccess: canInvite, openInviteDialog }) => (
        <SplashScreen
          title="Get Started with Annotation Queues"
          description="Annotation queues help you manage manual annotation/labeling for your LLM projects. Create queues, define annotation metrics, and track progress."
          valuePropositions={getValuePropositions(
            canInvite ? openInviteDialog : undefined,
          )}
          primaryAction={{
            label: "Create Annotation Queue",
            component: (
              <LockedActionButton
                lock="annotation-queues"
                variant="default"
                hasAccess={!disabled}
                used={queueCount}
                onClick={onClick}
                icon={<PlusIcon size="base" aria-hidden="true" />}
                size="lg"
              >
                <span className="ml-1 text-sm font-normal">New queue</span>
              </LockedActionButton>
            ),
          }}
          secondaryAction={{
            label: "Learn More",
            href: "https://langfuse.com/docs/evaluation/evaluation-methods/annotation-queues",
          }}
          videoSrc="https://static.langfuse.com/prod-assets/onboarding/annotation-queue-overview-v2.mp4"
        />
      )}
    </ConnectedCreateProjectMemberDialogController>
  );
}
