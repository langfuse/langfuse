import { useCallback, useMemo } from "react";
import { useSession } from "next-auth/react";

import { createUserTableColumn } from "@/src/components/design-system/table/columns/createUserTableColumn";
import Header from "@/src/components/layouts/header";
import { TableCard } from "@/src/components/TableCard/TableCard";
import { Card } from "@/src/components/ui/card";
import { api } from "@/src/utils/api";

import {
  type ConnectedAppRow,
  connectedAppColumns,
  useConnectedAppsTableData,
  useDisconnectAction,
} from "./connectedAppColumns";
import { ConnectMcpClientInstructions } from "./ConnectMcpClientInstructions";
import { DisconnectAppDialog } from "./DisconnectAppDialog";
import { OAuthDeveloperGuide } from "./OAuthDeveloperGuide";

const DOCS_URL =
  "https://langfuse.com/docs/api-and-data-platform/features/mcp-server";

/**
 * ProjectConnectedAppsSettings is the project's back office for OAuth
 * connections: members who manage the project see and can disconnect every
 * member's apps, everyone else sees their own.
 */
export function ProjectConnectedAppsSettings({
  projectId,
}: {
  projectId: string;
}) {
  const session = useSession();
  const serverInfo = api.oauth.serverInfo.useQuery();
  const apps = api.oauth.projectConnectedApps.useQuery(
    { projectId },
    { enabled: serverInfo.data?.enabled === true },
  );
  const data = useConnectedAppsTableData({
    data: apps.data?.apps,
    isLoading: serverInfo.isLoading || apps.isLoading,
    isError: serverInfo.isError || apps.isError,
  });
  const canManageAll = apps.data?.canManageAll ?? false;
  const userId = session.data?.user?.id;
  const canDisconnect = useCallback(
    (app: ConnectedAppRow) => canManageAll || app.user.id === userId,
    [canManageAll, userId],
  );
  const columns = useMemo(
    () =>
      connectedAppColumns(
        createUserTableColumn<ConnectedAppRow>({
          accessorKey: "user",
          header: "Member",
          variant: "avatar",
          enableResizing: false,
          getUser: (user) => (user ? { type: "user", user } : undefined),
        }),
      ),
    [],
  );

  return (
    <div className="flex flex-col gap-6">
      <div>
        <Header
          title="Connected apps"
          help={{
            description:
              "OAuth apps, such as MCP clients, that members signed in to for this project.",
            href: DOCS_URL,
          }}
        />
        <p className="text-muted-foreground mb-4 text-sm">
          {canManageAll
            ? "Apps that members of this project signed in to. An app acts as the member who connected it, limited to this project and the access they chose. You can disconnect any of them."
            : "Apps you signed in to for this project. An app acts as you, limited to this project and the access you chose."}
        </p>
        <DisconnectAppDialog surface="project">
          {(openDialog) => (
            <AppsTable
              data={data}
              columns={columns}
              canDisconnect={canDisconnect}
              onDisconnect={openDialog}
            />
          )}
        </DisconnectAppDialog>
      </div>
      {serverInfo.data?.enabled ? (
        <>
          <div>
            <Header title="Connect an MCP client" />
            <Card className="p-4">
              <ConnectMcpClientInstructions mcpUrl={serverInfo.data.mcpUrl} />
            </Card>
          </div>
          <div>
            <Header title="Build an integration" />
            <p className="text-muted-foreground mb-2 text-sm">
              How OAuth clients connect to Langfuse, for developers and admins.
            </p>
            <Card className="px-4">
              <OAuthDeveloperGuide server={serverInfo.data} />
            </Card>
          </div>
        </>
      ) : null}
    </div>
  );
}

function AppsTable({
  data,
  columns,
  canDisconnect,
  onDisconnect,
}: {
  data: ReturnType<typeof useConnectedAppsTableData>;
  columns: ReturnType<typeof connectedAppColumns>;
  canDisconnect: (app: ConnectedAppRow) => boolean;
  onDisconnect: (app: ConnectedAppRow) => void;
}) {
  const actions = useDisconnectAction(canDisconnect, onDisconnect);
  return (
    <TableCard
      tableName="Project connected apps"
      columnOrderKey="projectConnectedAppsColumnOrder"
      columns={columns}
      actions={actions}
      data={data}
      noResultsMessage="No apps are connected to this project yet."
    />
  );
}
