import startCase from "lodash/startCase";

import { Banner } from "@/src/components/design-system/Banner/Banner";
import { CodeSection } from "@/src/components/design-system/CodeSection/CodeSection";
import Header from "@/src/components/layouts/header";
import { CreateApiKeyButton } from "@/src/features/public-api/components/CreateApiKeyButton";
import { ConnectedApiKeySettingsTable } from "@/src/features/public-api/components/ApiKeySettingsTable/ConnectedApiKeySettingsTable";
import {
  projectIdPlaceholder,
  useLangfuseEnvCode,
} from "@/src/features/public-api/hooks/useLangfuseEnvCode";
import { useHasOrganizationAccess } from "@/src/features/rbac/utils/checkOrganizationAccess";
import { useHasProjectAccess } from "@/src/features/rbac/utils/checkProjectAccess";

type ApiKeyScope = "project" | "organization";

export function ApiKeyList(props: { entityId: string; scope: ApiKeyScope }) {
  const { entityId, scope } = props;
  const envCode = useLangfuseEnvCode(exampleProjectId(entityId, scope));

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
          hasWriteAccess ? (
            <CreateApiKeyButton entityId={entityId} scope={scope} />
          ) : undefined
        }
      />
      <div className="space-y-1.5">
        <CodeSection
          title=".env"
          variant="outline"
          copiedMessage="Secrets are not included, create a new key to copy them."
          content={envCode}
        />
        <EnvPublicKeyNote scope={scope} />
      </div>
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

/** exampleProjectId is the project id the .env example uses: the project itself, or a placeholder for an organization. */
function exampleProjectId(entityId: string, scope: ApiKeyScope): string {
  if (scope === "project") return entityId;
  return projectIdPlaceholder;
}

/** EnvPublicKeyNote explains why the .env snippet places a project ID in LANGFUSE_PUBLIC_KEY. */
function EnvPublicKeyNote({ scope }: { scope: ApiKeyScope }) {
  return (
    <p className="text-muted-foreground text-xs">
      <code className="bg-muted rounded-md px-1 py-px font-mono text-xs">
        LANGFUSE_PUBLIC_KEY
      </code>{" "}
      {scope === "project" ? (
        <>
          uses this project&apos;s ID. Key-specific{" "}
          <code className="bg-muted rounded-md px-1 py-px font-mono text-xs">
            pk-lf-...
          </code>{" "}
          public keys from the table below also work.
        </>
      ) : (
        "takes the target project's ID so SDK requests select a project."
      )}
    </p>
  );
}
