import { type ReactNode } from "react";
import type { TopicFacet, TopicRule } from "@langfuse/shared/topics";
import { Dialog } from "@/src/components/design-system/Dialog/Dialog";
import { DialogController } from "@/src/components/design-system/DialogController/DialogController";
import { NewMapDialog } from "./NewMapDialog";
import { TopicFacetUpdateDialog } from "./TopicFacetUpdateDialog";
import { SnapshotDialog } from "./SnapshotDialog";
import { TopicRefreshMapDialog } from "./TopicRefreshMapDialog";
import { TopicRuleDialog } from "./TopicRuleDialog";
import { type TopicRuleMap } from "./topic-maps";
import { topicModelsReady } from "./topic-setup-flow";
import type { ConfigureTopicsSettingsInput } from "./useTopicSettings";

export type TopicSliceDialog =
  | { kind: "map" }
  | { kind: "snapshot" }
  | { kind: "rule"; rule: TopicRule }
  | { kind: "refresh"; rule: TopicRuleMap }
  | { kind: "facet-update" };

/**
 * Owns the New map, New snapshot, Edit map and Refresh map dialogs, which open
 * from the map picker, the actions menu and empty states.
 */
export function TopicSliceDialogController({
  projectId,
  settings,
  settingsError,
  facets,
  mapDisabledReason,
  onAnalysisStarted,
  onRuleCreated,
  onCreateFacet,
  children,
}: {
  projectId: string;
  settings: ConfigureTopicsSettingsInput["stored"] | undefined;
  settingsError: string | null;
  facets: TopicFacet[];
  /** Why no further map can be created; absent when it can. */
  mapDisabledReason?: string;
  onAnalysisStarted: (executionId: string) => void;
  onRuleCreated: (ruleId: string) => void;
  /** Opens the new facet page; absent when the project cannot create facets. */
  onCreateFacet?: () => void;
  children: (control: {
    openSliceDialog: (dialog: TopicSliceDialog) => void;
  }) => ReactNode;
}) {
  return (
    <DialogController<TopicSliceDialog>
      renderDialog={({ state, closeDialog }) => {
        if (state.kind === "facet-update")
          return (
            <TopicFacetUpdateDialog
              projectId={projectId}
              closeDialog={closeDialog}
            />
          );
        if (state.kind === "refresh")
          return (
            <TopicRefreshMapDialog
              projectId={projectId}
              rule={state.rule}
              closeDialog={closeDialog}
            />
          );
        if (!settings)
          return (
            <Dialog title="Topics" size="md">
              <Dialog.Body>
                {settingsError ?? "Loading Topics settings…"}
              </Dialog.Body>
            </Dialog>
          );
        if (state.kind === "map")
          return (
            <NewMapDialog
              projectId={projectId}
              policy={settings}
              facets={facets}
              disabledReason={mapDisabledReason}
              onCreated={onRuleCreated}
              onCreateFacet={onCreateFacet}
              closeDialog={closeDialog}
            />
          );
        if (state.kind === "snapshot")
          return (
            <SnapshotDialog
              projectId={projectId}
              maxSnapshotTraces={settings.maxSnapshotTraces}
              facets={facets}
              onStarted={onAnalysisStarted}
              onCreateFacet={onCreateFacet}
              closeDialog={closeDialog}
            />
          );
        return (
          <TopicRuleDialog
            projectId={projectId}
            policy={settings}
            topicsOff={
              settings.enabled === false ||
              (settings.managedByOrganization && !topicModelsReady(settings))
            }
            facets={facets}
            rule={state.rule}
            onCreateFacet={onCreateFacet}
            closeDialog={closeDialog}
          />
        );
      }}
    >
      {({ openDialog }) => children({ openSliceDialog: openDialog })}
    </DialogController>
  );
}
