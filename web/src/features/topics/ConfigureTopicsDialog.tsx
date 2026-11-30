import { useId, useState, type ReactNode } from "react";
import { Badge } from "@/src/components/design-system/Badge/Badge";
import { Banner } from "@/src/components/design-system/Banner/Banner";
import { ConfirmationDialogController } from "@/src/components/design-system/ConfirmationDialogController/ConfirmationDialogController";
import { Dialog } from "@/src/components/design-system/Dialog/Dialog";
import { Input } from "@/src/components/design-system/Input/Input";
import { Switch } from "@/src/components/design-system/Switch/Switch";
import { PopoverTrigger } from "@/src/components/ui/popover";
import {
  JudgeModelPicker,
  JudgeModelPickerTrigger,
} from "@/src/features/evals/v2/components/Evaluators/JudgeModelPicker/JudgeModelPicker";
import { type JudgeModel } from "@/src/features/evals/v2/judgeModel";
import {
  TOPICS_MAX_EMBEDDING_DIMENSIONS,
  TOPICS_MIN_EMBEDDING_DIMENSIONS,
} from "@langfuse/shared/topics";
import { samplingLabel } from "./topic-maps";

type TopicsProcessingRule = {
  id: string;
  name: string;
  enabled: boolean;
  sampling: number;
  facetCount: number;
};

type TopicsProcessingControl = {
  enabled: boolean;
  /** A missing stored model blocks turning Topics processing on. */
  missingModel: boolean;
  rules: TopicsProcessingRule[];
  pending: boolean;
  pendingRuleId: string | null;
  error?: string | null;
  ruleError?: string | null;
  onClearError?: () => void;
  onSetEnabled: (enabled: boolean) => void | Promise<void>;
  onSetRuleEnabled: (ruleId: string, enabled: boolean) => void | Promise<void>;
};

export type TopicSlotCheck = {
  status: "idle" | "testing" | "ok" | "error";
  message?: string;
};

export type ConfigureTopicsSaveDraft = {
  summary: JudgeModel | null;
  embedding: JudgeModel | null;
  embeddingDimensions: string;
  clustering: JudgeModel | null;
  idleSeconds: string;
};

type ConfigureTopicsDraft = {
  summary: JudgeModel | null;
  embedding: JudgeModel | null;
  embeddingDimensions: string;
  clustering: JudgeModel | null;
  idleSeconds: string;
  /**
   * Summaries were embedded with the saved embedding model and dimensions, so
   * the server rejects any other.
   */
  hasEmbeddings: boolean;
  /**
   * Automatic processing of new traces is on, so Save tests every model.
   * Otherwise Save tests only the models that changed.
   */
  automaticProcessing: boolean;
};

type ConfigureTopicsDialogProps = {
  providerGroups: Array<[string, string[]]>;
  embeddingProviderGroups?: Array<[string, string[]]>;
  draft: ConfigureTopicsDraft;
  closeDialog: () => void;
  onConfigureProviders: () => void;
  onSave: (draft: ConfigureTopicsSaveDraft) => void | Promise<void>;
  onSlotCommit?: (
    slot: "summary" | "embedding" | "clustering",
    model: JudgeModel,
    dimensions: string,
  ) => void;
  slotChecks?: Partial<
    Record<"summary" | "embedding" | "clustering", TopicSlotCheck>
  >;
  canWrite?: boolean;
  saving?: boolean;
  saveError?: string | null;
  /** Shown once the project has at least one Topics rule. */
  processingControl?: TopicsProcessingControl;
} & (
  | { notice: "none" }
  | {
      notice: "paused";
      shortLabel: string;
      pausedAgo: string;
      message: string;
    }
);

const SLOT_COPY = {
  summary: {
    label: "Facet summaries",
    recommendation:
      "Choose a strong but cost-efficient model, such as GPT-6 Luna or Claude Haiku 5.5. It runs once per trace.",
  },
  embedding: {
    label: "Embeddings",
    recommendation:
      "Choose an embedding model your connection offers, such as text-embedding-3-small.",
  },
  clustering: {
    label: "Topic clustering",
    recommendation:
      "Choose a slightly stronger model, such as GPT-5.6 Terra, GPT-6.1 Sol, or Claude Sonnet. It runs when topics are updated, manually or once or twice a day.",
  },
} as const;

/** Dialog content; render it from a `DialogController`. */
export function ConfigureTopicsDialog(props: ConfigureTopicsDialogProps) {
  const {
    closeDialog,
    draft,
    canWrite = true,
    onConfigureProviders,
    onSave,
    onSlotCommit,
    providerGroups,
    embeddingProviderGroups = providerGroups,
    saveError = null,
    saving = false,
    slotChecks,
    processingControl,
  } = props;
  const paused =
    props.notice === "paused"
      ? {
          shortLabel: props.shortLabel,
          pausedAgo: props.pausedAgo,
          message: props.message,
        }
      : null;
  const formId = useId();
  const [summary, setSummary] = useState(draft.summary);
  const [embedding, setEmbedding] = useState(draft.embedding);
  const [dimensions, setDimensions] = useState(draft.embeddingDimensions);
  const [clustering, setClustering] = useState(draft.clustering);
  const [idleSeconds, setIdleSeconds] = useState(draft.idleSeconds);
  const modelsReady = Boolean(summary && embedding && clustering);
  const testsReady =
    !slotChecks ||
    (["summary", "embedding", "clustering"] as const).every(
      (slot) => slotChecks[slot]?.status === "ok",
    );
  const modelsPass = modelsReady && testsReady;
  const selected = { summary, embedding, clustering };
  // With automatic processing off the server tests only changed slots.
  const changedSlotsPass = (["summary", "embedding", "clustering"] as const)
    .filter(
      (slot) =>
        selected[slot] &&
        (!sameModel(selected[slot], draft[slot]) ||
          (slot === "embedding" && dimensions !== draft.embeddingDimensions)),
    )
    .every((slot) => !slotChecks || slotChecks[slot]?.status === "ok");
  // The lock covers the model and dimensions, not the connection, so the same
  // model can still move to another connection.
  const lockedEmbedding = draft.hasEmbeddings ? draft.embedding : null;
  const leavesLockedEmbedding =
    lockedEmbedding !== null &&
    embedding !== null &&
    (embedding.model !== lockedEmbedding.model ||
      Number(dimensions) !== Number(draft.embeddingDimensions));
  const canSave =
    canWrite &&
    !saving &&
    !leavesLockedEmbedding &&
    (draft.automaticProcessing ? modelsPass : changedSlotsPass);
  const commitSlot = (
    slot: "summary" | "embedding" | "clustering",
    model: JudgeModel,
    nextDimensions = dimensions,
  ) => {
    onSlotCommit?.(slot, model, nextDimensions);
  };
  return (
    <Dialog
      title="Settings"
      size="lg"
      actions={[
        {
          label: "Save",
          type: "submit",
          form: formId,
          loading: saving,
          disabled: !canSave,
        },
      ]}
    >
      <form
        id={formId}
        className="flex min-h-0 flex-1 flex-col"
        onSubmit={(event) => {
          event.preventDefault();
          Promise.resolve(
            onSave({
              summary,
              embedding,
              embeddingDimensions: dimensions,
              clustering,
              idleSeconds,
            }),
          )
            .then(closeDialog)
            .catch(() => undefined);
        }}
      >
        <div className="flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto px-4 pb-4">
          <Banner variant="info">
            Applies to every map in this project. Questions and filters live in
            Edit map.
          </Banner>
          {processingControl ? (
            <TopicsProcessingSection
              control={processingControl}
              canWrite={canWrite}
            />
          ) : null}
          {paused ? (
            <PausedNotice
              shortLabel={paused.shortLabel}
              pausedAgo={paused.pausedAgo}
              message={paused.message}
              onConfigureProviders={onConfigureProviders}
            />
          ) : null}
          <SettingsSection
            title="Models"
            description="The connections and models used for summaries, embeddings, and clustering."
          >
            <ModelSlot
              name="summary"
              model={summary}
              disabled={!canWrite}
              check={slotChecks?.summary}
              connectionMissing={paused !== null}
              providerGroups={providerGroups}
              onConfigureProviders={onConfigureProviders}
              onSelect={(model) => {
                setSummary(model);
                commitSlot("summary", model);
              }}
            />
            <ModelSlot
              name="embedding"
              model={embedding}
              disabled={!canWrite}
              check={slotChecks?.embedding}
              dimensions={dimensions}
              onDimensionsChange={(value) => {
                setDimensions(value);
                if (embedding) commitSlot("embedding", embedding, value);
              }}
              providerGroups={embeddingProviderGroups}
              onConfigureProviders={onConfigureProviders}
              onSelect={(model) => {
                setEmbedding(model);
                commitSlot("embedding", model);
              }}
            >
              {lockedEmbedding && leavesLockedEmbedding ? (
                <EmbeddingLockedWarning
                  model={lockedEmbedding.model}
                  dimensions={draft.embeddingDimensions}
                />
              ) : null}
            </ModelSlot>
            <ModelSlot
              name="clustering"
              model={clustering}
              disabled={!canWrite}
              check={slotChecks?.clustering}
              providerGroups={providerGroups}
              onConfigureProviders={onConfigureProviders}
              onSelect={(model) => {
                setClustering(model);
                commitSlot("clustering", model);
              }}
            />
          </SettingsSection>
          <SettingsSection
            title="Trace readiness"
            description="Set when a trace is ready to be summarized across the project."
          >
            <div className="flex items-center gap-2">
              <div className="w-24 shrink-0">
                <Input
                  aria-label="Seconds to wait after the last observation"
                  type="number"
                  inputMode="numeric"
                  min={60}
                  max={3600}
                  value={idleSeconds}
                  onChange={(event) => setIdleSeconds(event.target.value)}
                />
              </div>
              <p className="text-muted-foreground text-sm">
                seconds to wait after the last observation before considering
                the trace done and summarizing it.
              </p>
            </div>
          </SettingsSection>
        </div>
        {saveError ? (
          <p className="text-destructive px-4 pb-2 text-sm">{saveError}</p>
        ) : null}
      </form>
    </Dialog>
  );
}

function ModelSlot({
  check,
  children,
  connectionMissing = false,
  dimensions,
  disabled = false,
  model,
  name,
  onConfigureProviders,
  onDimensionsChange,
  onSelect,
  providerGroups,
}: {
  check?: TopicSlotCheck;
  /** Shown under the fields, as wide as them. */
  children?: ReactNode;
  connectionMissing?: boolean;
  dimensions?: string;
  disabled?: boolean;
  model: JudgeModel | null;
  name: keyof typeof SLOT_COPY;
  onConfigureProviders: () => void;
  onDimensionsChange?: (dimensions: string) => void;
  onSelect: (model: JudgeModel) => void;
  providerGroups: Array<[string, string[]]>;
}) {
  const [open, setOpen] = useState(false);
  const copy = SLOT_COPY[name];
  const dimensionsInput =
    dimensions !== undefined ? (
      <div className={`w-20 shrink-0 ${disabled ? "pointer-events-none" : ""}`}>
        <Input
          aria-label="Embedding dimensions"
          type="number"
          inputMode="numeric"
          min={TOPICS_MIN_EMBEDDING_DIMENSIONS}
          max={TOPICS_MAX_EMBEDDING_DIMENSIONS}
          value={dimensions}
          disabled={disabled}
          onChange={(event) => onDimensionsChange?.(event.target.value)}
        />
      </div>
    ) : null;

  return (
    <div className="flex flex-col items-start gap-2 sm:flex-row">
      <p className="flex shrink-0 items-center text-sm font-bold sm:h-8 sm:w-36">
        {copy.label}
      </p>
      <div className="flex w-full min-w-0 flex-1 flex-col gap-1">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <div
            className={`min-w-0 flex-1 [&_button]:w-full ${disabled ? "[&_button]:pointer-events-none" : ""}`}
          >
            <JudgeModelPicker
              purpose="decision"
              open={open && !disabled}
              onOpenChange={setOpen}
              providerGroups={providerGroups}
              selectedModel={model}
              onSelect={onSelect}
              onConfigureProviders={onConfigureProviders}
            >
              <PopoverTrigger asChild>
                <JudgeModelPickerTrigger
                  mode={model ? "custom" : "default"}
                  selectedModel={model}
                  disabled={disabled}
                  modelAvailability={
                    connectionMissing ? "missing" : "available"
                  }
                />
              </PopoverTrigger>
            </JudgeModelPicker>
          </div>
          {dimensionsInput}
        </div>
        <SlotStatus check={check} recommendation={copy.recommendation} />
        {children}
      </div>
    </div>
  );
}

// A test status replaces the recommendation, so the field keeps one line below it.
function SlotStatus({
  check,
  recommendation,
}: {
  check?: TopicSlotCheck;
  recommendation: string;
}) {
  if (check?.status === "testing")
    return <p className="text-muted-foreground text-xs">Testing this model…</p>;
  if (check?.status === "error" && check.message)
    return <p className="text-destructive text-xs">{check.message}</p>;
  return <p className="text-muted-foreground text-xs">{recommendation}</p>;
}

function EmbeddingLockedWarning({
  dimensions,
  model,
}: {
  dimensions: string;
  model: string;
}) {
  return (
    <Banner variant="warning">
      <p>
        This can&apos;t change once summaries are embedded: vectors from another
        model or size can&apos;t be grouped with the existing ones. Keep{" "}
        <span className="font-mono">{model}</span> at {dimensions} dimensions;
        you can still pick it on another connection.
      </p>
    </Banner>
  );
}

function PausedNotice({
  message,
  onConfigureProviders,
  pausedAgo,
  shortLabel,
}: {
  message: string;
  onConfigureProviders: () => void;
  pausedAgo: string;
  shortLabel: string;
}) {
  return (
    <Banner
      variant="warning"
      title="Topics paused"
      actions={[
        {
          text: "Open LLM connections",
          onClick: onConfigureProviders,
        },
      ]}
    >
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-bold">{shortLabel}</span>
        <span className="bg-border h-1 w-1 rounded-full" />
        <span>Paused {pausedAgo}</span>
      </div>
      <p className="mt-2">{message}</p>
      <p className="mt-1">
        Saving here keeps automatic processing paused. Turn it back on once the
        models work.
      </p>
    </Banner>
  );
}

function processingStatusBadge(enabled: boolean, activeCount: number) {
  if (!enabled) return <Badge text="OFF" size="sm" color="filled" />;
  if (activeCount > 0) return <Badge text="ON" size="sm" color="success" />;
  return <Badge text="ON · 0 ACTIVE" size="sm" color="warning" />;
}

function processingDescription(enabled: boolean, activeRuleCount: number) {
  if (!enabled) {
    if (activeRuleCount > 0) {
      return activeRuleCount === 1
        ? "Automatic analysis is off for this project. 1 rule is still active and will resume when Topics is turned back on."
        : `Automatic analysis is off for this project. ${activeRuleCount} rules are still active and will resume when Topics is turned back on.`;
    }
    return "Automatic analysis is off for this project. All rules are paused until you turn Topics back on and re-activate them.";
  }
  if (activeRuleCount > 0)
    return "Automatic analysis is on for this project. Turning it off pauses all active rules.";
  return "Automatic analysis is on, but all rules are paused. Turn on the rules you want to run.";
}

function processingConfirmCopy(
  confirmingOff: boolean,
  activeRules: TopicsProcessingRule[],
) {
  const count = activeRules.length;
  const names = activeRules.map((rule) => rule.name).join(", ");
  if (confirmingOff) {
    return {
      title: "Turn off Topics?",
      text:
        count === 1
          ? `This pauses 1 active rule (${names}) and stops new traces from being analyzed. Turning Topics back on later will not re-activate it automatically.`
          : `This pauses ${count} active rules (${names}) and stops new traces from being analyzed. Turning Topics back on later will not re-activate them automatically.`,
      confirmLabel:
        count === 1
          ? "Pause 1 rule and turn off"
          : `Pause ${count} rules and turn off`,
      variant: "destructive" as const,
    };
  }
  return {
    title: "Turn on Topics?",
    text:
      count === 1
        ? `This enables Topics processing and immediately resumes 1 active rule (${names}).`
        : `This enables Topics processing and immediately resumes ${count} active rules (${names}).`,
    confirmLabel:
      count === 1
        ? "Turn on and resume 1 rule"
        : `Turn on and resume ${count} rules`,
    variant: "default" as const,
  };
}

function ruleStatusBadge(processingEnabled: boolean, ruleEnabled: boolean) {
  if (!ruleEnabled) return <Badge text="PAUSED" size="sm" color="filled" />;
  if (processingEnabled) return <Badge text="LIVE" size="sm" color="success" />;
  return <Badge text="ACTIVE" size="sm" color="warning" />;
}

function TopicsProcessingSection({
  control,
  canWrite,
}: {
  control: TopicsProcessingControl;
  canWrite: boolean;
}) {
  const masterId = useId();
  const activeRules = control.rules.filter((rule) => rule.enabled);
  const activeRuleCount = activeRules.length;
  const confirmingOff = control.enabled;
  const confirmCopy = processingConfirmCopy(confirmingOff, activeRules);
  const statusBadge = processingStatusBadge(
    control.enabled,
    control.enabled ? activeRuleCount : 0,
  );
  const description = processingDescription(control.enabled, activeRuleCount);

  return (
    <ConfirmationDialogController
      title={confirmCopy.title}
      text={confirmCopy.text}
      confirmLabel={confirmCopy.confirmLabel}
      variant={confirmCopy.variant}
      noCapture
      loading={control.pending}
      error={control.error ?? undefined}
      onConfirm={() => control.onSetEnabled(!confirmingOff)}
    >
      {({ isOpen: confirmOpen, openDialog: openConfirm }) => (
        <section className="flex min-w-0 flex-col gap-3">
          <div className="flex items-start justify-between gap-3">
            <div className="flex min-w-0 flex-col gap-1">
              <span className="flex items-center gap-2">
                <label
                  htmlFor={masterId}
                  className="text-sm leading-none font-bold"
                >
                  Topics processing
                </label>
                {statusBadge}
              </span>
              <p className="text-muted-foreground text-sm">{description}</p>
            </div>
            <Switch
              id={masterId}
              color="green"
              checked={control.enabled}
              disabled={
                !canWrite ||
                control.pending ||
                control.pendingRuleId !== null ||
                (!control.enabled && control.missingModel)
              }
              onCheckedChange={(next) => {
                if (activeRuleCount > 0) {
                  control.onClearError?.();
                  openConfirm();
                  return;
                }
                Promise.resolve(control.onSetEnabled(next)).catch(
                  () => undefined,
                );
              }}
            />
          </div>

          {!control.enabled && control.missingModel ? (
            <p className="text-muted-foreground text-xs">
              Save all three models below before turning Topics on.
            </p>
          ) : null}

          {control.error && !confirmOpen ? (
            <Banner variant="error" title="Could not update Topics processing">
              <p>{control.error}</p>
            </Banner>
          ) : null}

          {control.ruleError ? (
            <Banner variant="error" title="Could not update rule">
              <p>{control.ruleError}</p>
            </Banner>
          ) : null}

          {control.enabled &&
          control.rules.length > 0 &&
          activeRuleCount === 0 ? (
            <Banner variant="warning" title="All rules remain paused">
              <p>
                Turning Topics on does not re-activate paused rules
                automatically. Turn on the rules below that you want to run.
              </p>
            </Banner>
          ) : null}

          {control.rules.length > 0 ? (
            <div className="ph-no-capture divide-y rounded-md border">
              {control.rules.map((rule) => {
                const ruleBusy =
                  control.pending || control.pendingRuleId !== null;
                return (
                  <div
                    key={rule.id}
                    className="flex items-center justify-between gap-3 px-3 py-2.5"
                  >
                    <div className="flex min-w-0 flex-col gap-0.5">
                      <span className="flex items-center gap-2">
                        <span
                          title={rule.name}
                          className={
                            control.enabled
                              ? "truncate text-sm font-medium"
                              : "text-muted-foreground truncate text-sm font-medium"
                          }
                        >
                          {rule.name}
                        </span>
                        {ruleStatusBadge(control.enabled, rule.enabled)}
                      </span>
                      <span className="text-muted-foreground text-xs">
                        {samplingLabel(rule.sampling)} sampled ·{" "}
                        {rule.facetCount}{" "}
                        {rule.facetCount === 1 ? "facet" : "facets"}
                      </span>
                    </div>
                    <Switch
                      size="sm"
                      color="green"
                      aria-label={`Toggle ${rule.name}`}
                      checked={rule.enabled}
                      disabled={
                        !canWrite ||
                        ruleBusy ||
                        (!control.enabled && !rule.enabled)
                      }
                      onCheckedChange={(next) => {
                        Promise.resolve(
                          control.onSetRuleEnabled(rule.id, next),
                        ).catch(() => undefined);
                      }}
                    />
                  </div>
                );
              })}
            </div>
          ) : null}
        </section>
      )}
    </ConfirmationDialogController>
  );
}

function sameModel(a: JudgeModel | null, b: JudgeModel | null) {
  return a?.provider === b?.provider && a?.model === b?.model;
}

/** A titled block of the Settings dialog, styled like the scan dialogs' sections. */
function SettingsSection({
  title,
  description,
  children,
}: {
  title: string;
  description: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="flex min-w-0 flex-col gap-3">
      <div className="flex flex-col gap-1">
        <h3 className="text-sm font-bold">{title}</h3>
        <p className="text-muted-foreground text-sm">{description}</p>
      </div>
      {children}
    </section>
  );
}
