import { useState } from "react";
import { type FilterState, type HomeDashboardPresetId } from "@langfuse/shared";
import { type ViewVersion } from "@langfuse/shared/query";
import { type MultiQueryConfig } from "@langfuse/shared/dashboards";
import { HomeChartTemplateDialog } from "./HomeChartTemplateDialog";
import { Dialog } from "@/src/components/design-system/Dialog/Dialog";
import { DialogController } from "@/src/components/design-system/DialogController/DialogController";
import { type PresetSelection } from "@/src/features/dashboard/components/home-preset-registry";
import { showErrorToast } from "@/src/features/notifications/showErrorToast";
import { api } from "@/src/utils/api";
import { classifyTrpcToastError } from "@/src/utils/trpcErrorClassification";
import { buildHomeWidgetRecipe } from "./homeWidgetRecipes";
import { HomePresetSelectionDialog } from "./HomePresetSelectionDialog";

type CopyRequest = {
  presetId: HomeDashboardPresetId;
  selection: PresetSelection;
  place: (widgetId: string) => boolean;
};

export function useCopyHomeWidget({
  projectId,
  version,
  dateRange,
  filterState,
}: {
  projectId: string;
  version: ViewVersion;
  dateRange: { from: Date; to: Date } | undefined;
  filterState: FilterState;
}) {
  const utils = api.useUtils();
  const create = api.dashboardWidgets.saveDefinition.useMutation();
  const remove = api.dashboardWidgets.delete.useMutation();
  const [pending, setPending] = useState<CopyRequest>();
  const save = async (request: CopyRequest, config: MultiQueryConfig) => {
    try {
      const { widget } = await create.mutateAsync({
        projectId,
        definition: { version: 2, kind: "multiQuery", config },
      });
      if (!request.place(widget.id))
        await remove.mutateAsync({ projectId, widgetId: widget.id });
      await utils.dashboardWidgets.invalidate();
    } catch (error) {
      showErrorToast(
        "Failed to copy Home card",
        error instanceof Error ? error.message : "Unknown error",
        classifyTrpcToastError(error, "widget.clone"),
      );
    }
  };
  const copy = (request: CopyRequest) => setPending(request);
  const selectionDialog = pending && (
    <DialogController
      key={pending.presetId}
      initialState={() => true}
      onDismiss={() => setPending(undefined)}
      renderDialog={({ closeDialog }) => (
        <HomeCopyPicker
          request={pending}
          projectId={projectId}
          version={version}
          dateRange={dateRange}
          filterState={filterState}
          onChoose={(config) => {
            closeDialog();
            setPending(undefined);
            save(pending, config);
          }}
        />
      )}
    >
      {() => null}
    </DialogController>
  );
  return { copy, selectionDialog };
}

function HomeCopyPicker({
  request,
  projectId,
  version,
  dateRange,
  filterState,
  onChoose,
}: {
  request: CopyRequest;
  projectId: string;
  version: ViewVersion;
  dateRange: { from: Date; to: Date } | undefined;
  filterState: FilterState;
  onChoose: (config: MultiQueryConfig) => void;
}) {
  const [recipe, setRecipe] = useState(() =>
    buildHomeWidgetRecipe(request.presetId, { ...request.selection, version }),
  );
  if ("config" in recipe)
    return (
      <HomeChartTemplateDialog
        config={recipe.config}
        description="Choose the chart to copy to this dashboard. The original card stays unchanged."
        onChoose={onChoose}
      />
    );
  if (!dateRange)
    return (
      <Dialog
        title="Choose a date range"
        closeLabel="Close"
        text="Choose a dashboard date range before copying this card."
      />
    );
  return (
    <HomePresetSelectionDialog
      preset={{
        source: { placementId: "copy", presetId: request.presetId },
        selection: request.selection,
        template: true,
      }}
      projectId={projectId}
      version={version}
      dateRange={dateRange}
      filterState={filterState}
      actionLabel="Choose chart"
      onContinue={setRecipe}
    />
  );
}
