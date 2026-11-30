import { type ReactNode } from "react";
import type { TopicFacet, TopicRule } from "@langfuse/shared/topics";
import { DialogController } from "@/src/components/design-system/DialogController/DialogController";
import { CreateTopicFacetDialog } from "./CreateTopicFacetDialog";
import { NewMapDialog } from "./NewMapDialog";
import { SnapshotDialog } from "./SnapshotDialog";
import { TopicRefreshMapDialog } from "./TopicRefreshMapDialog";
import { TopicRuleDialog } from "./TopicRuleDialog";
import { type TopicRuleMap } from "./topic-maps";

export type TopicSliceDialog =
  | { kind: "map" }
  | { kind: "snapshot" }
  | { kind: "rule"; rule: TopicRule }
  | { kind: "refresh"; rule: TopicRuleMap }
  | { kind: "facet"; rule?: TopicRule };

/**
 * Owns the New map, New snapshot, Edit map, Refresh map and New facet dialogs,
 * which open from the map picker, the actions menu, facet tabs and empty states.
 */
export function TopicSliceDialogController({
  projectId,
  facets,
  mapDisabledReason,
  onAnalysisStarted,
  onRuleCreated,
  onFacetCreated,
  children,
}: {
  projectId: string;
  facets: TopicFacet[];
  /** Why no further map can be created; absent when it can. */
  mapDisabledReason?: string;
  onAnalysisStarted: (executionId: string) => void;
  onRuleCreated: (ruleId: string) => void;
  onFacetCreated?: (facetId: string) => void;
  children: (control: {
    openSliceDialog: (dialog: TopicSliceDialog) => void;
  }) => ReactNode;
}) {
  return (
    <DialogController<TopicSliceDialog>
      renderDialog={({ state, closeDialog }) => {
        if (state.kind === "facet")
          return (
            <CreateTopicFacetDialog
              projectId={projectId}
              activeRule={state.rule}
              onCreated={onFacetCreated}
              closeDialog={closeDialog}
            />
          );
        if (state.kind === "map")
          return (
            <NewMapDialog
              projectId={projectId}
              facets={facets}
              disabledReason={mapDisabledReason}
              onCreated={onRuleCreated}
              closeDialog={closeDialog}
            />
          );
        if (state.kind === "snapshot")
          return (
            <SnapshotDialog
              projectId={projectId}
              facets={facets}
              onStarted={onAnalysisStarted}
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
        return (
          <TopicRuleDialog
            projectId={projectId}
            facets={facets}
            rule={state.rule}
            closeDialog={closeDialog}
          />
        );
      }}
    >
      {({ openDialog }) => children({ openSliceDialog: openDialog })}
    </DialogController>
  );
}
