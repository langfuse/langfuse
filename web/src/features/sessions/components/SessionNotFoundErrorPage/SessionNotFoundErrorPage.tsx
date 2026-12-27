import { ErrorPage } from "@/src/components/ErrorPage";
import { useIsAuthenticatedAndProjectMember } from "@/src/features/auth/hooks";

export function SessionNotFoundErrorPage({
  projectId,
  isRetrying,
  onRetry,
}: {
  projectId: string;
  isRetrying: boolean;
  onRetry: () => void;
}) {
  const hasProjectAccess = useIsAuthenticatedAndProjectMember(projectId);
  const notFoundButtons = [
    {
      label: "Retry",
      variant: hasProjectAccess ? ("primary" as const) : ("secondary" as const),
      isLoading: isRetrying,
      onClick: onRetry,
    },
    ...(hasProjectAccess
      ? [
          {
            label: "Back to sessions",
            variant: "secondary" as const,
            href: `/project/${projectId}/sessions`,
          },
        ]
      : []),
  ];

  return (
    <ErrorPage
      title="Session not found"
      message="This session doesn't exist or is still being processed."
      additionalButtons={notFoundButtons}
    />
  );
}
