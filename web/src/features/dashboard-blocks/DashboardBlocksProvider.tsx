import { DashboardBlockEditor } from "./DashboardBlockEditor";
import { type ReactNode, useEffect, useRef, useState } from "react";
import {
  getPendingPresetEdit,
  clearPendingPresetEdit,
} from "./homePresetNavigation";
import { type FilterState } from "@langfuse/shared";
import { Button } from "@/src/components/design-system/Button/Button";
import { Dialog } from "@/src/components/design-system/Dialog/Dialog";
import { DialogController } from "@/src/components/design-system/DialogController/DialogController";
import { type DashboardPlacement } from "@/src/features/widgets/components/DashboardGrid";
import { type ResolvedReadPath } from "@/src/features/events/hooks/useReadPath";
import { usePostHogClientCapture } from "@/src/features/posthog-analytics/usePostHogClientCapture";
import {
  DashboardBlocksContext,
  type BlockEditorRequest,
  type DashboardBlocksContextValue,
} from "./dashboard-block-context";
import { useDashboardBlockCapabilities } from "./useDashboardBlockCapabilities";

export function DashboardBlocksProvider({
  projectId,
  dashboardId,
  canEdit,
  canCloneToEdit = false,
  readPath,
  dateRange,
  dashboardDefaultRange,
  filterState,
  widgets,
  dashboardState,
  children,
}: {
  projectId: string;
  dashboardId: string;
  canEdit: boolean;
  canCloneToEdit?: boolean;
  readPath: ResolvedReadPath;
  dateRange: { from: Date; to: Date } | undefined;
  /** The dashboard's saved default range, as a `dateRange` token. */
  dashboardDefaultRange?: string | null;
  filterState: FilterState;
  widgets: DashboardPlacement[];
  dashboardState:
    | { status: "loading" }
    | { status: "ready" }
    | { status: "error"; retry: () => void };
  children: ReactNode;
}) {
  const capture = usePostHogClientCapture();
  const conversion = useRef<
    { sourceKind: "home_card" | "saved_widget"; chartCount: number } | undefined
  >(undefined);
  const trackConversion = (
    action: "opened" | "succeeded",
    sourceKind: "home_card" | "saved_widget",
    chartCount: number,
  ) => {
    capture("dashboard:widget_conversion", {
      action,
      sourceKind,
      chartCount,
      isV4: readPath === "v4",
    });
    conversion.current =
      action === "opened" ? { sourceKind, chartCount } : undefined;
  };
  const [pendingEdit] = useState(() =>
    getPendingPresetEdit(projectId, dashboardId),
  );
  const presetInCopy = pendingEdit?.preset;
  const dismissPreset = useRef(presetInCopy?.source.presetId);
  useEffect(() => {
    if (pendingEdit) clearPendingPresetEdit(pendingEdit);
  }, [pendingEdit]);
  const dashboardReady = dashboardState.status === "ready";
  const canAuthor = dashboardReady && (canEdit || canCloneToEdit);
  const capabilitiesQuery = useDashboardBlockCapabilities(projectId, canAuthor);
  const capabilities = canAuthor
    ? (capabilitiesQuery.data ?? { multiQuery: false, markdown: false })
    : { multiQuery: false, markdown: false };
  const capabilitiesPending =
    dashboardState.status === "loading" ||
    (canAuthor && capabilitiesQuery.isPending);
  const dashboardError =
    dashboardState.status === "error"
      ? "This dashboard could not be loaded. Please try again."
      : null;
  const capabilitiesError =
    dashboardError ??
    (capabilitiesQuery.isError && !capabilitiesQuery.data
      ? "Could not load widget permissions. Please try again."
      : null);
  const retryCapabilities =
    dashboardState.status === "error"
      ? dashboardState.retry
      : () => capabilitiesQuery.refetch();
  const track: DashboardBlocksContextValue["track"] = (
    action,
    blockKind,
    isNew,
    presetId,
  ) =>
    capture("dashboard:block_interaction", {
      action,
      blockKind,
      isNew,
      ...(presetId && { presetId }),
      isV4: readPath === "v4",
    });
  return (
    <DialogController<BlockEditorRequest>
      initialState={() =>
        presetInCopy
          ? { kind: "multiQuery", preset: presetInCopy }
          : pendingEdit?.widget
      }
      onDismiss={() => {
        if (conversion.current) {
          capture("dashboard:widget_conversion", {
            action: "cancelled",
            ...conversion.current,
            isV4: readPath === "v4",
          });
          conversion.current = undefined;
        } else {
          track(
            "cancel",
            dismissPreset.current ? "multiQuery" : undefined,
            false,
            dismissPreset.current,
          );
        }
      }}
      renderDialog={({ state: request, closeDialog }) => {
        if (dashboardError)
          return (
            <Dialog title="Widget unavailable" noCapture>
              <Dialog.Body>
                <div className="flex flex-col items-start gap-4">
                  <p role="alert">{dashboardError}</p>
                  <Button
                    text="Try again"
                    variant="outline"
                    onClick={retryCapabilities}
                  />
                </div>
              </Dialog.Body>
            </Dialog>
          );
        const preset =
          request.kind === "multiQuery" ? request.preset : undefined;
        const isNew = !request.definition && !preset;
        if (
          (preset && preset === presetInCopy) ||
          request === pendingEdit?.widget
        ) {
          if (capabilitiesPending)
            return (
              <Dialog title="Opening widget" noCapture>
                <Dialog.Body>
                  <div className="bg-skeleton h-64 w-full rounded-md" />
                </Dialog.Body>
              </Dialog>
            );
          const placement = widgets.find(
            (widget) =>
              widget.id === (preset?.source.placementId ?? request.placementId),
          );
          if (
            preset &&
            (placement?.type !== "preset" ||
              placement.presetId !== preset.source.presetId)
          )
            return (
              <Dialog title="Edit widget" closeLabel="Close" noCapture>
                <Dialog.Body>
                  This copy no longer contains the selected widget.
                </Dialog.Body>
              </Dialog>
            );
        }
        return (
          <DashboardBlockEditor
            request={request}
            onConversion={trackConversion}
            placement={widgets.find(
              (widget) =>
                widget.id ===
                (preset?.source.placementId ?? request.placementId),
            )}
            projectId={projectId}
            dashboardId={dashboardId}
            dashboardDefaultRange={dashboardDefaultRange}
            canEdit={canEdit && capabilities[request.kind]}
            {...(pendingEdit &&
            ((preset && preset === pendingEdit.preset) ||
              request === pendingEdit.widget)
              ? pendingEdit.preview
              : { readPath, dateRange, filterState })}
            onSaved={() => {
              track(
                preset ? "preset_convert" : "save",
                request.kind,
                isNew,
                preset?.source.presetId,
              );
              closeDialog();
            }}
            onCancel={() => {
              track("cancel", request.kind, isNew, preset?.source.presetId);
              closeDialog();
            }}
          />
        );
      }}
    >
      {({ openDialog }) => (
        <DashboardBlocksContext.Provider
          value={{
            projectId,
            dashboardId,
            canEdit,
            readPath,
            dateRange,
            filterState,
            capabilitiesPending,
            capabilitiesError,
            retryCapabilities,
            capabilities,
            openEditor: (request) => {
              if (!canEdit || !capabilities[request.kind]) return;
              dismissPreset.current =
                request.kind === "multiQuery"
                  ? request.preset?.source.presetId
                  : undefined;
              if (request.kind === "multiQuery" && request.preset)
                track(
                  "preset_edit",
                  request.kind,
                  false,
                  request.preset.source.presetId,
                );
              else
                track(
                  request.definition ? "edit" : "add",
                  request.kind,
                  !request.definition,
                );
              openDialog(request);
            },
            track,
          }}
        >
          {children}
        </DashboardBlocksContext.Provider>
      )}
    </DialogController>
  );
}
