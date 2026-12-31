import { useEffect } from "react";
import { useSession } from "next-auth/react";
import { useRouter } from "next/router";

import { ErrorPage } from "@/src/components/ErrorPage";
import { organizationApiKeysHref } from "@/src/features/apiKeys/fns/organizationApiKeysHref";
import { useQueryProject } from "@/src/features/projects/hooks";

/** ProjectApiKeysRedirect sends the project's API keys page to the org's, or says the project is out of reach */
export function ProjectApiKeysRedirect() {
  const router = useRouter();
  const session = useSession();
  const { organization } = useQueryProject();

  useEffect(() => {
    if (!organization) return;
    router
      .replace(organizationApiKeysHref({ orgId: organization.id }))
      .catch(() => undefined);
  }, [organization, router]);

  if (!organization && router.isReady && session.status !== "loading") {
    return (
      <ErrorPage
        title="Project not found"
        message="The project does not exist or you do not have access to it."
        additionalButton={{ label: "Go home", href: "/" }}
      />
    );
  }
  return "Redirecting...";
}
