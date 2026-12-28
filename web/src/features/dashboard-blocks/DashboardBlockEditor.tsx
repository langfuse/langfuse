import { MultiQueryEditor } from "./multi-query/MultiQueryEditor";
import { useState } from "react";
import { type FilterState } from "@langfuse/shared";
import {
  flattenMultiQueryTab,
  type EditableWidgetDefinition,
  type MultiQueryConfig,
} from "@langfuse/shared/dashboards";
import { type DashboardPlacement } from "@/src/features/widgets/components/DashboardGrid";
import { HomeCardConversionDialog } from "./HomeCardConversionDialog";
import { HomeChartTemplateDialog } from "./HomeChartTemplateDialog";
import { Dialog } from "@/src/components/design-system/Dialog/Dialog";
import { api } from "@/src/utils/api";
import { type ResolvedReadPath } from "@/src/features/events/hooks/useReadPath";
import { type BlockEditorRequest } from "./dashboard-block-context";
import { buildHomeWidgetRecipe } from "./homeWidgetRecipes";
import { HomePresetSelectionDialog } from "./HomePresetSelectionDialog";
import { DashboardMarkdownEditor } from "./DashboardMarkdownEditor";
export function DashboardBlockEditor({
  request,
  placement,
  projectId,
  dashboardId,
  canEdit,
  readPath,
  dateRange,
  dashboardDefaultRange,
  filterState,
  onSaved,
  onConversion,
  onCancel,
}: {
  request: BlockEditorRequest;
  placement: DashboardPlacement | undefined;
  projectId: string;
  dashboardId: string;
  canEdit: boolean;
  readPath: ResolvedReadPath;
  dateRange: { from: Date; to: Date } | undefined;
  dashboardDefaultRange?: string | null;
  filterState: FilterState;
  onSaved: () => void;
  onConversion?: (
    action: "opened" | "succeeded",
    sourceKind: "home_card" | "saved_widget",
    chartCount: number,
  ) => void;
  onCancel: () => void;
}) {
  const utils = api.useUtils();
  const [sourcePlacement] = useState(placement);
  const [chosenChart, setChosenChart] = useState<MultiQueryConfig>();
  const [recipe, setRecipe] = useState(() =>
    request.kind === "multiQuery" && request.preset
      ? buildHomeWidgetRecipe(request.preset.source.presetId, {
          ...request.preset.selection,
          isTemplate: request.preset.template === true,
          version: readPath === "v4" ? "v2" : "v1",
        })
      : undefined,
  );
  const convert = api.dashboardWidgets.convertToCharts.useMutation({
    onSuccess: async (_result, variables) => {
      onConversion?.("succeeded", "home_card", variables.definitions.length);
      await Promise.all([
        utils.dashboard.invalidate(),
        utils.dashboardWidgets.invalidate(),
      ]);
      onSaved();
    },
  });
  const mutation = api.dashboardWidgets.saveDefinition.useMutation({
    onSuccess: async () => {
      await Promise.all([
        utils.dashboard.invalidate(),
        utils.dashboardWidgets.invalidate(),
      ]);
    },
  });
  const finishSave = () => onSaved();
  const error = saveErrorMessage(mutation.isError, mutation.error?.data?.code);
  const save = (content: EditableWidgetDefinition) => {
    if (!canEdit || mutation.isPending) return;
    mutation.mutate(
      {
        projectId,
        dashboardId,
        widgetId: request.widgetId,
        expectedRevision: request.expectedRevision,
        replacePlacementId: request.managedSource
          ? request.placementId
          : undefined,
        managedSource: request.managedSource,
        definition: content,
      },
      { onSuccess: () => finishSave() },
    );
  };
  if (!canEdit)
    return (
      <Dialog title="Editing unavailable" closeLabel="Close" noCapture>
        <Dialog.Body>
          <p className="text-muted-foreground text-sm">
            You can no longer edit this widget.
          </p>
        </Dialog.Body>
      </Dialog>
    );
  if (
    request.managedSource &&
    (sourcePlacement?.type !== "widget" ||
      sourcePlacement.widgetId !== request.managedSource.widgetId)
  )
    return (
      <Dialog title="Edit widget" closeLabel="Close" noCapture>
        <Dialog.Body>
          This copy no longer contains the selected widget.
        </Dialog.Body>
      </Dialog>
    );
  if (request.kind === "markdown")
    return (
      <DashboardMarkdownEditor
        initial={
          request.definition?.kind === "markdown"
            ? request.definition.config
            : { title: "", content: "" }
        }
        pending={mutation.isPending}
        error={error}
        onSave={(config) =>
          save({ schemaVersion: 1, kind: "markdown", config })
        }
        onCancel={onCancel}
      />
    );
  // The score analytics template asks for several scores, each with two
  // charts, so one of them still has to be chosen.
  const choosesChart =
    request.preset?.template === true &&
    request.preset.source.presetId === "home-score-analytics";
  if (recipe && "reason" in recipe) {
    if (
      request.preset &&
      dateRange &&
      [
        "home-score-analytics",
        "home-model-usage",
        "home-generation-latency",
      ].includes(request.preset.source.presetId)
    )
      return (
        <HomePresetSelectionDialog
          preset={request.preset}
          projectId={projectId}
          dateRange={dateRange}
          filterState={filterState}
          version={readPath === "v4" ? "v2" : "v1"}
          onContinue={setRecipe}
          actionLabel={
            request.preset.template && !choosesChart
              ? "Open editor"
              : "Choose charts"
          }
        />
      );
    return (
      <Dialog title="Edit Home card" closeLabel="Close" noCapture>
        <Dialog.Body>
          <p className="text-muted-foreground text-sm">{recipe.reason}</p>
        </Dialog.Body>
      </Dialog>
    );
  }
  if (recipe && !request.preset?.template) {
    if (sourcePlacement?.type !== "preset")
      return (
        <Dialog title="Conversion unavailable" closeLabel="Close" noCapture>
          <Dialog.Body>
            This card is no longer on the dashboard. Close and reopen it.
          </Dialog.Body>
        </Dialog>
      );
    return (
      <HomeCardConversionDialog
        onOpened={(chartCount) =>
          onConversion?.("opened", "home_card", chartCount)
        }
        config={{
          ...recipe.config,
          tabs: recipe.config.tabs.filter((tab) =>
            recipe.conversionTabIds.includes(tab.id),
          ),
        }}
        pending={convert.isPending}
        error={saveErrorMessage(convert.isError, convert.error?.data?.code)}
        onConvert={(definitions) => {
          if (!canEdit || convert.isPending) return;
          convert.mutate({
            projectId,
            dashboardId,
            placement: sourcePlacement,
            definitions,
          });
        }}
      />
    );
  }
  const savedConfig =
    request.definition?.kind === "multiQuery"
      ? request.definition.config
      : undefined;
  if (recipe && choosesChart && !chosenChart && recipe.config.tabs.length > 1)
    return (
      <HomeChartTemplateDialog
        config={recipe.config}
        description="Choose a starting point. You can change its queries, filters and visualization in the editor."
        onChoose={setChosenChart}
      />
    );
  // Any other template with several charts opens on its first one.
  const firstChart = recipe
    ? flattenMultiQueryTab(recipe.config, recipe.config.tabs[0]!)
    : undefined;
  return (
    <MultiQueryEditor
      isNew={!request.definition}
      initial={savedConfig ?? chosenChart ?? firstChart}
      chartType={request.chartType}
      projectId={projectId}
      dateRange={dateRange}
      dashboardDefaultRange={dashboardDefaultRange}
      filterState={filterState}
      readPath={readPath}
      savePending={mutation.isPending}
      saveError={error}
      onSave={(config) =>
        save({ schemaVersion: 1, kind: "multiQuery", config })
      }
      onCancel={onCancel}
    />
  );
}

function saveErrorMessage(failed: boolean, code: string | undefined) {
  if (!failed) return undefined;
  if (code === "CONFLICT")
    return "This widget changed in another session. Cancel and reopen the editor to see the latest version.";
  return "Could not save this widget. Your draft is still here. Try again.";
}
