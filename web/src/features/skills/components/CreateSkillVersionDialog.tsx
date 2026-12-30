import { useStore } from "zustand";
import { Save } from "@langfuse/icons";
import { Banner } from "@/src/components/design-system/Banner/Banner";
import { Dialog } from "@/src/components/design-system/Dialog/Dialog";
import { FormError } from "@/src/components/design-system/FormError/FormError";
import { Label } from "@/src/components/ui/label";
import { Textarea } from "@/src/components/ui/textarea";
import { type SkillEditorStore } from "@/src/features/skills/components/skillEditorStore";
import { SkillDraftChanges } from "./SkillDraftChanges";

export function CreateSkillVersionDialog({
  projectId,
  store,
  name,
  isFirstVersion,
  isSaving,
  disabled,
  error,
  onConfirm,
}: {
  projectId: string;
  store: SkillEditorStore;
  name: string;
  isFirstVersion: boolean;
  isSaving: boolean;
  disabled: boolean;
  error?: string | null;
  onConfirm: () => Promise<void>;
}) {
  const originalName = useStore(store, (state) =>
    state.baseVersion === null ? null : state.name,
  );
  const commitMessage = useStore(store, (state) => state.commitMessage);
  const setCommitMessage = useStore(
    store,
    (state) => state.actions.setCommitMessage,
  );

  return (
    <Dialog
      title={isFirstVersion ? "Create skill" : "Create new version"}
      size="xxl"
      actions={[
        {
          label: isFirstVersion ? "Create skill" : "Create version",
          icon: Save,
          loading: isSaving,
          disabled,
          onClick: onConfirm,
        },
      ]}
    >
      <Dialog.Body>
        <div className="ph-no-capture flex min-h-0 flex-1 flex-col gap-4">
          <div className="flex shrink-0 flex-col gap-4">
            <p className="text-muted-foreground">
              {isFirstVersion ? (
                <>
                  Create <strong>{name}</strong> as a new skill using the
                  current files.
                </>
              ) : (
                <>
                  Commit the current draft of <strong>{name}</strong> as an
                  immutable version.
                </>
              )}
            </p>
            {isFirstVersion && originalName ? (
              <Banner variant="warning" title="You are duplicating this skill">
                This creates <strong>{name}</strong> as a separate skill,
                starting at version 1. <strong>{originalName}</strong> stays
                unchanged.
              </Banner>
            ) : null}
            <div className="grid gap-2">
              <Label htmlFor="skill-version-note">Version note</Label>
              <p className="text-muted-foreground text-sm">
                Describe the changes in this version to make the history easier
                to understand.
              </p>
              <Textarea
                id="skill-version-note"
                value={commitMessage}
                onChange={(event) => setCommitMessage(event.target.value)}
                placeholder="Add version note…"
                rows={3}
                autoFocus
              />
            </div>
            <FormError message={error} announce />
          </div>
          <h3 className="shrink-0 text-sm font-bold">File changes</h3>
          <SkillDraftChanges
            projectId={projectId}
            store={store}
            isFirstVersion={isFirstVersion}
          />
        </div>
      </Dialog.Body>
    </Dialog>
  );
}
