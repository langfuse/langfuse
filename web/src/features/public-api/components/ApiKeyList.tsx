import startCase from "lodash/startCase";

import { Banner } from "@/src/components/design-system/Banner/Banner";
import { CodeSection } from "@/src/components/design-system/CodeSection/CodeSection";
import Header from "@/src/components/layouts/header";
import { CreateApiKeyButton } from "@/src/features/apiKeys/components/CreateApiKeyButton";
import { ConnectedApiKeySettingsTable } from "@/src/features/public-api/components/ApiKeySettingsTable/ConnectedApiKeySettingsTable";
import {
  projectIdPlaceholder,
  useLangfuseEnvCode,
} from "@/src/features/public-api/hooks/useLangfuseEnvCode";
import { type ApiKeyResource } from "@/src/features/apiKeys/fns/apiKeyRoleDisabledReason";
import { useProject } from "@/src/features/projects/hooks";
import { useHasOrganizationAccess } from "@/src/features/rbac/utils/checkOrganizationAccess";
import { useHasProjectAccess } from "@/src/features/rbac/utils/checkProjectAccess";

type ApiKeyScope = "project" | "organization";

export function ApiKeyList(props: { entityId: string; scope: ApiKeyScope }) {
  const { entityId, scope } = props;
  const envCode = useLangfuseEnvCode(exampleProjectId(entityId, scope));
  const orgId = useApiKeyOrgId(entityId, scope);

  if (!entityId) {
    throw new Error(
      `${scope}Id is required for ApiKeyList with scope ${scope}`,
    );
  }

  const hasProjectReadAccess = useHasProjectAccess({
    projectId: entityId,
    scope: "apiKeys:read",
  });
  const hasProjectWriteAccess = useHasProjectAccess({
    projectId: entityId,
    scope: "apiKeys:CUD",
  });
  const hasOrganizationAccess = useHasOrganizationAccess({
    organizationId: entityId,
    scope: "organization:CRUD_apiKeys",
  });

  const hasAccess =
    scope === "project" ? hasProjectReadAccess : hasOrganizationAccess;
  const hasWriteAccess =
    scope === "project" ? hasProjectWriteAccess : hasOrganizationAccess;

  if (!hasAccess) {
    return (
      <div>
        <Header title="API Keys" />
        <Banner title="Access denied">
          You do not have permission to view API keys for this {scope}.
        </Banner>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <Header
        title={startCase(`${scope} API keys`)}
        help={{
          description: `Learn more about ${scope} API keys`,
          href:
            scope === "project"
              ? "https://langfuse.com/docs/api#authentication"
              : "https://langfuse.com/docs/administration/scim-and-org-api",
        }}
        actionButtons={
          hasWriteAccess && orgId ? (
            <CreateApiKeyButton
              orgId={orgId}
              defaultResource={defaultResourceOf(entityId, scope)}
            />
          ) : undefined
        }
      />
      <CodeSection
        title=".env"
        variant="outline"
        copiedMessage="Secrets are not included, create a new key to copy them."
        content={envCode}
      />
      {/* Remount per entity so search, filter and retained query rows never carry over to another org or project. */}
      <ConnectedApiKeySettingsTable
        key={entityId}
        entityId={entityId}
        scope={scope}
        hasWriteAccess={hasWriteAccess}
      />
    </div>
  );
}

/** useApiKeyOrgId is the org an entity's keys belong to: the org itself, or the project's org. */
function useApiKeyOrgId(
  entityId: string,
  scope: ApiKeyScope,
): string | undefined {
  const { organization } = useProject(projectIdOf(entityId, scope));
  if (scope === "organization") return entityId;
  return organization?.id;
}

/** projectIdOf is the entity's id when it is a project. */
function projectIdOf(entityId: string, scope: ApiKeyScope): string | null {
  if (scope === "project") return entityId;
  return null;
}

/** defaultResourceOf preselects the entity itself in the create dialog. */
function defaultResourceOf(
  entityId: string,
  scope: ApiKeyScope,
): ApiKeyResource {
  if (scope === "project") return { projectId: entityId };
  return { orgId: entityId };
}

/** exampleProjectId is the project id the .env example uses: the project itself, or a placeholder for an organization. */
function exampleProjectId(entityId: string, scope: ApiKeyScope): string {
  if (scope === "project") return entityId;
  return projectIdPlaceholder;
}
