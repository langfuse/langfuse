import { ExternalLink } from "@langfuse/icons";
import { showSuccessToast } from "@/src/features/notifications/showSuccessToast";
import { type ReactNode } from "react";
import { useRouter } from "next/router";

import { Dialog } from "@/src/components/design-system/Dialog/Dialog";
import { DialogController } from "@/src/components/design-system/DialogController/DialogController";
import { GATEWAY_INGESTION_PROJECT_TRANSFER_MESSAGE } from "@/src/features/ai-gateway/fns/gatewayIngestionModePolicy";
import { buildGatewayPagePath } from "@/src/features/ai-gateway/fns/gatewayUrls/buildGatewayPagePath";
import { TransferProjectDialog } from "@/src/features/projects/components/TransferProjectDialog";
import { usePostHogClientCapture } from "@/src/features/posthog-analytics/usePostHogClientCapture";
import {
  hasOrganizationAccess,
  useHasOrganizationAccess,
} from "@/src/features/rbac/utils/checkOrganizationAccess";
import { api } from "@/src/utils/api";
import { useSession } from "next-auth/react";

type TransferProjectDialogControllerProps = {
  project: {
    id: string;
    name: string;
  };
  organization: {
    id: string;
    name: string;
  };
  children: (control: {
    disabled: { reason: string } | undefined;
    openDialog: () => void;
  }) => ReactNode;
};

function getTransferDisabledReason(params: {
  hasAccess: boolean;
  isLoadingProtection: boolean;
}): { reason: string } | undefined {
  if (!params.hasAccess) {
    return { reason: "You don't have permission to transfer this project." };
  }
  if (params.isLoadingProtection) {
    return { reason: "Checking transfer eligibility..." };
  }
  return undefined;
}

export function TransferProjectDialogController({
  project,
  organization,
  children,
}: TransferProjectDialogControllerProps) {
  const router = useRouter();
  const capture = usePostHogClientCapture();
  const session = useSession();
  const hasAccess = useHasOrganizationAccess({
    organizationId: organization.id,
    scope: "projects:transfer_org",
  });
  const transferProtection = api.projects.transferProtection.useQuery(
    { projectId: project.id },
    { enabled: hasAccess },
  );
  const organizationsToTransferTo = (session.data?.user?.organizations ?? [])
    .filter((org) =>
      hasOrganizationAccess({
        session: session.data,
        organizationId: org.id,
        scope: "projects:transfer_org",
      }),
    )
    .filter((org) => org.id !== organization.id);

  const transferProject = api.projects.transfer.useMutation({
    onSuccess: async () => {
      // oxlint-disable-next-line typescript/no-deprecated -- Destructive exit redirects away after project transfer.
      showSuccessToast({
        operation: "project.transfer",
        title: "Project transferred",
        description:
          "The project is successfully transferred to the new organization. Redirecting...",
      });
      await new Promise((resolve) => setTimeout(resolve, 5000));
      session.update();
      // eslint-disable-next-line next-js/no-location-assign-relative-destination, @repo/no-location-navigation -- full page load resets client state after the project moves to another organization
      window.location.href = "/";
    },
  });

  const disabled = getTransferDisabledReason({
    hasAccess,
    isLoadingProtection: transferProtection.isLoading,
  });

  const onConfirm = (organizationId: string) => {
    capture("project_settings:project_delete");
    transferProject.mutate({
      projectId: project.id,
      targetOrgId: organizationId,
    });
  };

  return (
    <DialogController
      renderDialog={() => {
        if (transferProtection.data?.isGatewayIngestionProject) {
          return (
            <Dialog
              title="Project cannot be transferred"
              text={GATEWAY_INGESTION_PROJECT_TRANSFER_MESSAGE}
              actions={[
                {
                  label: "Open AI Gateway settings",
                  icon: ExternalLink,
                  onClick: () =>
                    router.push(buildGatewayPagePath(organization.id)),
                },
              ]}
            />
          );
        }

        return (
          <TransferProjectDialog
            projectName={project.name}
            organizationName={organization.name}
            organizations={organizationsToTransferTo}
            isPending={transferProject.isPending}
            onConfirm={onConfirm}
          />
        );
      }}
    >
      {({ openDialog }) =>
        children({
          disabled,
          openDialog: () => {
            if (!hasAccess || transferProtection.isLoading) return;
            openDialog();
          },
        })
      }
    </DialogController>
  );
}
