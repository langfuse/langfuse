import { useMemo, useState } from "react";
import { useRouter } from "next/router";
import { Edit, HomeIcon, PlusIcon, Trash2 } from "@langfuse/icons";
import Page from "@/src/components/layouts/Page";
import { ActionButton } from "@/src/components/ActionButton";
import { RouteParamsPendingFallback } from "@/src/components/RouteParamsPendingFallback/RouteParamsPendingFallback";
import {
  Table,
  type AsyncTableData,
} from "@/src/components/design-system/table/Table";
import { createLinkTableColumn } from "@/src/components/design-system/table/columns/createLinkTableColumn";
import { createTextTableColumn } from "@/src/components/design-system/table/columns/createTextTableColumn";
import { createBadgeTableColumn } from "@/src/components/design-system/table/columns/createBadgeTableColumn";
import { createDateTableColumn } from "@/src/components/design-system/table/columns/createDateTableColumn";
import { ConfirmationDialogController } from "@/src/components/design-system/ConfirmationDialogController/ConfirmationDialogController";
import { DialogController } from "@/src/components/design-system/DialogController/DialogController";
import { Dialog } from "@/src/components/design-system/Dialog/Dialog";
import { FormField } from "@/src/components/design-system/FormField/FormField";
import { Input } from "@/src/components/design-system/fields/Input/Input";
import { SelectInput } from "@/src/components/design-system/fields/SelectInput/SelectInput";
import { type LangfuseColumnDef } from "@/src/components/table/types";
import { useHasProjectAccess } from "@/src/features/rbac/utils/checkProjectAccess";
import { showErrorToast } from "@/src/features/notifications/showErrorToast";
import { classifyTrpcToastError } from "@/src/utils/trpcErrorClassification";
import {
  VIEW_TEMPLATES,
  VIEW_TEMPLATE_IDS,
  type ViewTemplateId,
} from "@/src/features/views/definition/templates";
import { useReadyRouteParams } from "@/src/hooks/useReadyRouteParams";
import { api } from "@/src/utils/api";

type ViewRow = {
  id: string;
  name: string;
  description: string;
  isHome: boolean;
  createdAt: Date;
  updatedAt: Date;
};

export default function ViewsIndexPage() {
  const route = useReadyRouteParams(["projectId"]);
  if (!route.ready) return <RouteParamsPendingFallback />;
  return <ViewsIndex projectId={route.params.projectId} />;
}

function NewViewDialog({
  projectId,
  closeDialog,
}: {
  projectId: string;
  closeDialog: () => void;
}) {
  const router = useRouter();
  const [name, setName] = useState("Agents");
  const [template, setTemplate] = useState<ViewTemplateId>("agents");
  const create = api.views.create.useMutation({
    onSuccess: (created) => {
      closeDialog();
      router.push(`/project/${projectId}/views/${created.id}`);
    },
    onError: (error) =>
      showErrorToast(
        "Failed to create view",
        error.message,
        classifyTrpcToastError(error, "views.create"),
      ),
  });
  const formId = "new-view-form";
  return (
    <Dialog
      title="New view"
      description="A view is a set of routed pages built from curated requests and Langfuse components."
      actions={[
        {
          label: "Create view",
          type: "submit",
          form: formId,
          loading: create.isPending,
          disabled: name.trim() === "",
        },
      ]}
    >
      <Dialog.Body>
        <form
          id={formId}
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            create.mutate({ projectId, name, template });
          }}
        >
          <FormField label="Name" required>
            {({ id, inputDescribedById }) => (
              <Input
                id={id}
                aria-describedby={inputDescribedById}
                value={name}
                maxLength={120}
                onChange={(event) => setName(event.target.value)}
              />
            )}
          </FormField>
          <FormField
            label="Template"
            description={VIEW_TEMPLATES[template].description}
          >
            {({ id, inputDescribedById }) => (
              <SelectInput
                id={id}
                aria-label="Template"
                aria-describedby={inputDescribedById}
                options={VIEW_TEMPLATE_IDS.map((value) => ({
                  value,
                  label: VIEW_TEMPLATES[value].label,
                }))}
                value={template}
                placeholder="Choose a template"
                search={{ placeholder: "Search examples…" }}
                onValueChange={(next) => {
                  if (
                    name === VIEW_TEMPLATES[template].label ||
                    name === "Agents"
                  )
                    setName(VIEW_TEMPLATES[next].label);
                  setTemplate(next);
                }}
              />
            )}
          </FormField>
        </form>
      </Dialog.Body>
    </Dialog>
  );
}

function ViewsIndex({ projectId }: { projectId: string }) {
  const router = useRouter();
  const utils = api.useUtils();
  const hasAccess = useHasProjectAccess({ projectId, scope: "dashboards:CUD" });
  const views = api.views.all.useQuery({ projectId });
  const onError =
    (title: string, operation: "views.delete" | "views.setHome") =>
    (error: unknown) =>
      showErrorToast(
        title,
        error instanceof Error ? error.message : "Unknown error",
        classifyTrpcToastError(error, operation),
      );
  const remove = api.views.delete.useMutation({
    onSuccess: () => utils.views.invalidate(),
    onError: onError("Failed to delete view", "views.delete"),
  });
  const setHome = api.views.setHome.useMutation({
    onSuccess: () => utils.views.invalidate(),
    onError: onError("Failed to update Home", "views.setHome"),
  });

  const columns = useMemo<LangfuseColumnDef<ViewRow>[]>(
    () => [
      createLinkTableColumn<ViewRow>({
        accessorKey: "name",
        header: "Name",
        size: 200,
        getCell: (name, { row }) =>
          name
            ? {
                type: "link",
                props: {
                  path: `/project/${projectId}/views/${encodeURIComponent(row.original.id)}`,
                  value: name,
                },
              }
            : undefined,
      }),
      createTextTableColumn<ViewRow>({
        accessorKey: "description",
        header: "Description",
        size: 300,
      }),
      createBadgeTableColumn<ViewRow>({
        range: "decorative",
        id: "home",
        accessorFn: (row) => (row.isHome ? "Home" : ""),
        header: "Home",
        size: 80,
        getBadge: (value) => ({ value, variant: "blue" }),
      }),
      createDateTableColumn<ViewRow>({
        accessorKey: "createdAt",
        header: "Created",
        mode: "relative",
        size: 80,
      }),
      createDateTableColumn<ViewRow>({
        accessorKey: "updatedAt",
        header: "Updated",
        mode: "relative",
        size: 80,
      }),
    ],
    [projectId],
  );

  const data = useMemo<AsyncTableData<ViewRow[]>>(() => {
    if (views.status === "pending") return { status: "loading" };
    if (views.status === "error")
      return { status: "error", error: views.error.message };
    return {
      status: "success",
      data: views.data.map((view) => ({
        ...view,
        description: view.description ?? "",
      })),
    };
  }, [views.status, views.data, views.error]);

  const noAccess = (action: string) =>
    hasAccess
      ? undefined
      : { reason: `You do not have permission to ${action} views` };

  return (
    <Page
      headerProps={{
        title: "Views",
        help: {
          description:
            "Views are routed dashboards: pages that take a parameter, tabs of Langfuse components, and links between them.",
        },
        actionButtonsRight: (
          <DialogController
            renderDialog={({ closeDialog }) => (
              <NewViewDialog projectId={projectId} closeDialog={closeDialog} />
            )}
          >
            {({ openDialog }) => (
              <ActionButton
                icon={
                  <PlusIcon size="base" color="default" aria-hidden="true" />
                }
                hasAccess={hasAccess}
                onClick={() => openDialog()}
                variant="default"
              >
                New view
              </ActionButton>
            )}
          </DialogController>
        ),
      }}
    >
      <ConfirmationDialogController<string>
        title="Delete view"
        text="This action cannot be undone. It permanently deletes this view."
        confirmLabel="Delete view"
        variant="destructive"
        loading={remove.isPending}
        onConfirm={async (viewId) => {
          await remove.mutateAsync({ projectId, viewId });
        }}
      >
        {({ openDialog: openDeleteDialog }) => (
          <div className="flex min-h-0 flex-1 flex-col">
            <Table
              tableName="views"
              columns={columns}
              data={data}
              topBorder={false}
              noResultsMessage="No views yet. Create one from a template."
              actions={(view) => [
                {
                  id: "edit",
                  type: "item",
                  title: "Edit",
                  icon: Edit,
                  disabled: noAccess("edit"),
                  onClick: () =>
                    router.push(
                      `/project/${projectId}/views/${view.id}?mode=edit`,
                    ),
                },
                {
                  id: "home",
                  type: "item",
                  title: view.isHome ? "Remove from Home" : "Set as Home",
                  icon: HomeIcon,
                  disabled: noAccess("change"),
                  onClick: () =>
                    setHome.mutate({
                      projectId,
                      viewId: view.isHome ? null : view.id,
                    }),
                },
                { id: "delete-separator", type: "separator" },
                {
                  id: "delete",
                  type: "item",
                  title: "Delete",
                  icon: Trash2,
                  variant: "destructive",
                  disabled: noAccess("delete"),
                  onClick: () => openDeleteDialog(view.id),
                },
              ]}
            />
          </div>
        )}
      </ConfirmationDialogController>
    </Page>
  );
}
