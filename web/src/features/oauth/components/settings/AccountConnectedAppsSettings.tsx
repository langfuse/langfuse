import { useMemo } from "react";

import { createTextTableColumn } from "@/src/components/design-system/table/columns/createTextTableColumn";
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

const DOCS_URL =
  "https://langfuse.com/docs/api-and-data-platform/features/mcp-server";

/** AccountConnectedAppsSettings lets a user review and disconnect every app they signed in to. */
export function AccountConnectedAppsSettings() {
  const serverInfo = api.oauth.serverInfo.useQuery();
  const apps = api.oauth.myConnectedApps.useQuery(undefined, {
    enabled: serverInfo.data?.enabled === true,
  });
  const data = useConnectedAppsTableData({
    data: apps.data,
    isLoading: serverInfo.isLoading || apps.isLoading,
    isError: serverInfo.isError || apps.isError,
  });
  const columns = useMemo(
    () =>
      connectedAppColumns(
        createTextTableColumn<ConnectedAppRow>({
          id: "project",
          accessorFn: (row) => `${row.organization.name} / ${row.project.name}`,
          header: "Project",
          enableResizing: false,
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
              "Apps you signed in to with your Langfuse account, such as MCP clients.",
            href: DOCS_URL,
          }}
        />
        <p className="text-muted-foreground mb-4 text-sm">
          Apps you allowed to use Langfuse on your behalf. Each one is limited
          to one project and the access you chose, and never gets more than your
          own role. Disconnecting signs the app out immediately.
        </p>
        <DisconnectAppDialog surface="account">
          {(openDialog) => (
            <AppsTable
              data={data}
              columns={columns}
              onDisconnect={openDialog}
            />
          )}
        </DisconnectAppDialog>
      </div>
      {serverInfo.data?.enabled ? (
        <div>
          <Header title="Connect an MCP client" />
          <Card className="p-4">
            <ConnectMcpClientInstructions mcpUrl={serverInfo.data.mcpUrl} />
          </Card>
        </div>
      ) : null}
    </div>
  );
}

function AppsTable({
  data,
  columns,
  onDisconnect,
}: {
  data: ReturnType<typeof useConnectedAppsTableData>;
  columns: ReturnType<typeof connectedAppColumns>;
  onDisconnect: (app: ConnectedAppRow) => void;
}) {
  const actions = useDisconnectAction(alwaysAllowed, onDisconnect);
  return (
    <TableCard
      tableName="Connected apps"
      columnOrderKey="accountConnectedAppsColumnOrder"
      columns={columns}
      actions={actions}
      data={data}
      noResultsMessage="You haven't connected any apps yet."
    />
  );
}

function alwaysAllowed() {
  return true;
}
