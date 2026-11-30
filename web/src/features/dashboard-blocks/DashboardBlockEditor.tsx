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
import { DashboardBlockPlacement } from "./DashboardBlockPlacement";
export function DashboardBlockEditor({
  request,
  placement,
  projectId,
  dashboardId,
  canEdit,
  readPath,
  dateRange,
  filterState,
  placementOptions,
  onSaved,
  onConversion,
  onPlacementChanged,
  onPreview,
  onCancel,
}: {
  request: BlockEditorRequest;
  placement: DashboardPlacement | undefined;
  projectId: string;
  dashboardId: string;
  canEdit: boolean;
  readPath: ResolvedReadPath;
  dateRange: { from: Date; to: Date } | undefined;
  filterState: FilterState;
  placementOptions: { value: string | null; label: string }[];
  onSaved: () => void;
  onConversion?: (
    action: "opened" | "succeeded",
    sourceKind: "home_card" | "saved_widget",
    chartCount: number,
  ) => void;
  onPlacementChanged: () => void;
  onPreview: () => void;
  onCancel: () => void;
}) {
  const utils = api.useUtils();
  const [sourcePlacement] = useState(placement);
  const [recipe, setRecipe] = useState(() =>
    request.kind === "multiQuery" && request.preset
      ? buildHomeWidgetRecipe(request.preset.source.presetId, {
          ...request.preset.selection,
          version: readPath === "v4" ? "v2" : "v1",
        })
      : undefined,
  );
  const [templateConfig, setTemplateConfig] = useState<MultiQueryConfig>();
  const convert = api.dashboardWidgets.convertToCharts.useMutation({
    onSuccess: async (_result, variables) => {
      onConversion?.(
        "succeeded",
        request.preset ? "home_card" : "saved_widget",
        variables.definitions.length,
      );
      await Promise.all([
        utils.dashboard.invalidate(),
        utils.dashboardWidgets.invalidate(),
      ]);
      onSaved();
    },
  });
  const [beforePlacementId, setBeforePlacementId] = useState<string | null>(
    null,
  );
  const updatePlacement = (next: string | null) => {
    if (next === beforePlacementId) return;
    setBeforePlacementId(next);
    onPlacementChanged();
  };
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
        beforePlacementId: beforePlacementId ?? undefined,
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
        sharedWidget={Boolean(request.widgetId)}
        initial={
          request.definition?.kind === "markdown"
            ? request.definition.config
            : { title: "", content: "" }
        }
        beforePlacementId={beforePlacementId}
        placementOptions={request.definition ? [] : placementOptions}
        pending={mutation.isPending}
        error={error}
        onPlacementChange={updatePlacement}
        onSave={(config) => save({ version: 1, kind: "markdown", config })}
        onCancel={onCancel}
        onPreview={onPreview}
      />
    );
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
          actionLabel="Choose charts"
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
  const legacyConfig =
    request.definition?.kind === "multiQuery" &&
    request.definition.version === 1
      ? request.definition.config
      : undefined;
  if ((recipe && !request.preset?.template) || legacyConfig) {
    if (!sourcePlacement)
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
          onConversion?.(
            "opened",
            request.preset ? "home_card" : "saved_widget",
            chartCount,
          )
        }
        config={legacyConfig ?? recipe!.config}
        context={{ projectId, readPath, dateRange, filterState }}
        pending={convert.isPending}
        error={saveErrorMessage(convert.isError, convert.error?.data?.code)}
        onConvert={(definitions) => {
          if (!canEdit || convert.isPending) return;
          convert.mutate({
            projectId,
            dashboardId,
            placement: sourcePlacement,
            expectedRevision: request.expectedRevision,
            definitions,
          });
        }}
      />
    );
  }
  if (recipe && !templateConfig && recipe.config.tabs.length > 1)
    return (
      <HomeChartTemplateDialog
        config={recipe.config}
        description="Choose a starting point. You can change its series, filters and visualization in the editor."
        onChoose={setTemplateConfig}
      />
    );
  return (
    <MultiQueryEditor
      initial={
        request.definition?.kind === "multiQuery" &&
        request.definition.version === 2
          ? request.definition.config
          : (templateConfig ??
            (recipe
              ? flattenMultiQueryTab(recipe.config, recipe.config.tabs[0]!)
              : undefined))
      }
      projectId={projectId}
      dateRange={dateRange}
      filterState={filterState}
      readPath={readPath}
      savePending={mutation.isPending}
      saveError={error}
      onSave={(config) => save({ version: 2, kind: "multiQuery", config })}
      onCancel={onCancel}
    >
      {!request.definition &&
        !request.preset &&
        placementOptions.length > 1 && (
          <DashboardBlockPlacement
            value={beforePlacementId}
            options={placementOptions}
            disabled={mutation.isPending}
            onChange={updatePlacement}
          />
        )}
      {request.widgetId && (
        <p className="text-muted-foreground text-sm">
          Changes apply wherever this widget is used.
        </p>
      )}
    </MultiQueryEditor>
  );
}

function saveErrorMessage(failed: boolean, code: string | undefined) {
  if (!failed) return undefined;
  if (code === "CONFLICT")
    return "This widget changed in another session. Cancel and reopen the editor to see the latest version.";
  return "Could not save this widget. Your draft is still here. Try again.";
}
