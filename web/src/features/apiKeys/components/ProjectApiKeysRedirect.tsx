import { useEffect } from "react";
import { useRouter } from "next/router";

import { organizationApiKeysHref } from "@/src/features/apiKeys/fns/organizationApiKeysHref";
import { useQueryProject } from "@/src/features/projects/hooks";

/** ProjectApiKeysRedirect sends the project's API keys page to the org's, narrowed to the project */
export function ProjectApiKeysRedirect() {
  const router = useRouter();
  const { project, organization } = useQueryProject();

  useEffect(() => {
    if (!project || !organization) return;
    router
      .replace(
        organizationApiKeysHref({
          orgId: organization.id,
          projectId: project.id,
        }),
      )
      .catch(() => undefined);
  }, [project, organization, router]);

  return "Redirecting...";
}
