import { useEffect } from "react";
import { useRouter } from "next/router";

import { organizationApiKeysHref } from "@/src/features/apiKeys/fns/organizationApiKeysHref";
import { useQueryProject } from "@/src/features/projects/hooks";

/** ProjectApiKeysRedirect sends the project's API keys page to the org's */
export function ProjectApiKeysRedirect() {
  const router = useRouter();
  const { organization } = useQueryProject();

  useEffect(() => {
    if (!organization) return;
    router
      .replace(organizationApiKeysHref({ orgId: organization.id }))
      .catch(() => undefined);
  }, [organization, router]);

  return "Redirecting...";
}
