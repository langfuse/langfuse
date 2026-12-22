import { useState, type ReactNode } from "react";
import type { FilterState } from "@langfuse/shared";
import type { TopicsModelSettings } from "@langfuse/shared/topics";
import { ManagedTopicModels } from "./ManagedTopicModels";
import { TopicTraceFilterSection } from "./TopicTraceFilterSection";
import { TopicSliceFields } from "./TopicSliceFields";
import type { TopicTraceFilterModel } from "./useTopicTraceFilter";
import {
  ChevronDown,
  ChevronRight,
  Clock,
  Copy,
  Info,
  Lock,
  RefreshCw,
} from "@langfuse/icons";
import { Banner } from "@/src/components/design-system/Banner/Banner";
import { copyTextToClipboard } from "@/src/utils/clipboard";
import { Badge } from "@/src/components/design-system/Badge/Badge";
import { Button } from "@/src/components/design-system/Button/Button";
import { Dialog } from "@/src/components/design-system/Dialog/Dialog";
import { FormError } from "@/src/components/design-system/FormError/FormError";
import { IconButton } from "@/src/components/design-system/IconButton/IconButton";
import { Input } from "@/src/components/design-system/fields/Input/Input";
import { PopoverTrigger } from "@/src/components/ui/popover";
import { Tooltip } from "@/src/components/design-system/Tooltip/Tooltip";
import { JudgeModelPicker } from "@/src/features/evals/v2/components/Evaluators/JudgeModelPicker/JudgeModelPicker";
import { type JudgeModel } from "@/src/features/evals/v2/judgeModel";
import {
  TOPIC_SETUP_BACKFILL_LIMIT,
  TOPIC_SETUP_WAIT_MINUTES,
  canLeaveTopicQuestions,
  isRecommendedTopicModel,
  backfillNotice,
  type TopicSetupQuestion,
  type TopicSetupStep,
  type TopicSetupWaitMinutes,
} from "./topic-setup-flow";

const STEP_TITLES: Record<TopicSetupStep, string> = {
  questions: "Set up topics",
  traces: "Select traces to analyze",
  review: "Review",
};

const STEP_NUMBERS: Record<TopicSetupStep, string> = {
  questions: "1 / 3",
  traces: "2 / 3",
  review: "3 / 3",
};

const MODEL_ROWS = [
  {
    slot: "summary",
    label: "Summaries",
    hint: "Reads each finished trace and writes one summary per facet. It runs once per trace, so choose a fast, cost-efficient model such as GPT-6 Luna or Claude Haiku 5.5.",
  },
  {
    slot: "embedding",
    label: "Embeddings",
    hint: "Embeddings turn each summary into a vector, so similar summaries group into topics. The model and dimensions are fixed once the first summaries are embedded, because vectors from different models can't be compared.",
  },
  {
    slot: "clustering",
    label: "Grouping",
    hint: "Names and describes each topic. Runs when topics change (usually once a day), so a stronger model such as GPT-6.1 Terra or Claude Sonnet 5.5 gives clear names & descriptions.",
  },
] as const satisfies ReadonlyArray<{
  slot: string;
  label: string;
  hint?: string;
}>;

export type TopicSetupPastCount =
  | { status: "loading" }
  | { status: "ready"; matched: number; dailyTraces: number }
  | { status: "error"; message: string };

export type TopicSetupFlowDialogProps = {
  advancedOpen: boolean;
  busy: boolean;
  canWrite: boolean;
  managedModels?: TopicsModelSettings;
  clustering: JudgeModel | null;
  /** Shown in the Review step below the trace summary. */
  costEstimate?: ReactNode;
  connectionCaption: string;
  /** False when the project has no AI connection yet; models cannot be picked. */
  hasConnection: boolean;
  /** Whether this user may add an AI connection; others are asked to contact an admin. */
  canAddConnection: boolean;
  embedding: JudgeModel | null;
  embeddingProviderGroups: Array<[string, string[]]>;
  error: string | null;
  /** Failed model test per slot, listed below the model rows. */
  slotErrors?: Partial<Record<"summary" | "embedding" | "clustering", string>>;
  onAdvancedOpenChange: (open: boolean) => void;
  onBack: () => void;
  onClusteringChange: (model: JudgeModel) => void;
  onConfigureProviders: () => void;
  /** Absolute link to the project's LLM connection settings, shared by non-admins. */
  connectionSettingsUrl: string;
  onEdit: (step: "questions" | "traces") => void;
  onEmbeddingChange: (model: JudgeModel) => void;
  /** Name of the map the setup creates, edited on the review step. */
  name: string;
  onNameChange: (name: string) => void;
  onNext: () => void;
  onQuestionEnabled: (
    name: TopicSetupQuestion["name"],
    enabled: boolean,
  ) => void;
  onSamplePercentChange: (percent: number) => void;
  onSummaryChange: (model: JudgeModel) => void;
  onWaitMinutesChange: (minutes: TopicSetupWaitMinutes) => void;
  pastCount: TopicSetupPastCount;
  providerGroups: Array<[string, string[]]>;
  questions: TopicSetupQuestion[];
  samplePercent: number;
  maxSamplePercent?: number;
  /** The first rule's observation filter; empty means every trace. */
  projectId: string;
  filter: FilterState;
  onFilterChange: (filter: FilterState) => void;
  traceFilter: TopicTraceFilterModel;
  step: TopicSetupStep;
  summary: JudgeModel | null;
  waitMinutes: TopicSetupWaitMinutes;
};

export function TopicSetupFlowDialog({
  advancedOpen,
  busy,
  canWrite,
  managedModels,
  clustering,
  costEstimate,
  connectionCaption,
  hasConnection,
  canAddConnection,
  embedding,
  embeddingProviderGroups,
  error,
  slotErrors = {},
  onAdvancedOpenChange,
  onBack,
  onClusteringChange,
  onConfigureProviders,
  connectionSettingsUrl,
  onEdit,
  onEmbeddingChange,
  name,
  onNameChange,
  onNext,
  onQuestionEnabled,
  onSamplePercentChange,
  onSummaryChange,
  onWaitMinutesChange,
  pastCount,
  providerGroups,
  questions,
  samplePercent,
  maxSamplePercent,
  filter,
  projectId,
  onFilterChange,
  traceFilter,
  step,
  summary,
  waitMinutes,
}: TopicSetupFlowDialogProps) {
  const filterValid = traceFilter.ready;
  const models = { summary, embedding, clustering };
  const onModelChange = {
    summary: onSummaryChange,
    embedding: onEmbeddingChange,
    clustering: onClusteringChange,
  };
  const groups = {
    summary: providerGroups,
    embedding: embeddingProviderGroups,
    clustering: providerGroups,
  };
  const canLeaveQuestions = canLeaveTopicQuestions({
    canWrite,
    questions,
    summary,
    embedding,
    clustering,
  });
  // The server picks its own traces, so a failed estimate must not block Start.
  const canStart =
    canWrite &&
    !busy &&
    pastCount.status !== "loading" &&
    name.trim().length > 0;
  // Without a connection, people who cannot add one only get a link to share and Close.
  const viewerBlocked = !managedModels && !hasConnection && !canAddConnection;
  // Without a connection Next stays clickable and opens the connection settings instead.
  const needsConnection =
    step === "questions" && !managedModels && !hasConnection;
  const nextDisabled = needsConnection
    ? false
    : nextStepDisabled({
        step,
        busy,
        canWrite,
        canLeaveQuestions,
        canStart: canStart && canLeaveQuestions && !traceFilter.error,
        filterValid: filterValid && canLeaveQuestions,
      });
  const notice =
    pastCount.status === "ready" ? backfillNotice(pastCount.matched) : null;

  return (
    <Dialog
      title={`${STEP_TITLES[step]} · ${STEP_NUMBERS[step]}`}
      size="lg"
      {...(viewerBlocked ? { closeLabel: "Close" } : {})}
    >
      <div className="flex min-h-0 flex-1 flex-col">
        <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-4 pb-4">
          {step === "questions" ? (
            <>
              <TopicSliceFields.Facets
                facets={questions.map((question) => ({
                  id: question.name,
                  name: question.name,
                  description: question.description,
                }))}
                selectedIds={questions
                  .filter((question) => question.enabled)
                  .map((question) => question.name)}
                disabled={!canWrite}
                onChange={(names) =>
                  questions.forEach((question) => {
                    const enabled = names.includes(question.name);
                    if (enabled !== question.enabled)
                      onQuestionEnabled(question.name, enabled);
                  })
                }
              />
              {managedModels ? (
                <ManagedTopicModels models={managedModels} />
              ) : (
                <section className="flex flex-col gap-2">
                  <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                    <h2 className="text-sm font-bold">
                      Select models for analysis
                    </h2>
                    {hasConnection && (
                      <span className="text-muted-foreground text-xs">
                        {connectionCaption}
                      </span>
                    )}
                  </div>
                  {viewerBlocked && (
                    <AskAdminForConnection url={connectionSettingsUrl} />
                  )}
                  {!hasConnection && canAddConnection && (
                    <AddConnectionCallout onAdd={onConfigureProviders} />
                  )}
                  {!viewerBlocked && !hasConnection && (
                    <div
                      aria-hidden="true"
                      className="pointer-events-none divide-y rounded-lg border text-sm opacity-45"
                    >
                      {MODEL_ROWS.map((row) => (
                        <div
                          key={row.slot}
                          className="grid gap-1 px-3.5 py-2.75 sm:grid-cols-[140px_minmax(0,1fr)] sm:items-center sm:gap-3"
                        >
                          <span>{row.label}</span>
                          <span className="text-muted-foreground">
                            No models yet
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                  {hasConnection && (
                    <div className="divide-y rounded-md border">
                      {MODEL_ROWS.map((row) => {
                        const model = models[row.slot];
                        return (
                          <ModelRow
                            key={row.slot}
                            label={row.label}
                            hint={"hint" in row ? row.hint : undefined}
                            model={model}
                            recommended={
                              model
                                ? isRecommendedTopicModel(row.slot, model.model)
                                : false
                            }
                            // A check in flight would report on a replaced model.
                            disabled={!canWrite || busy}
                            providerGroups={groups[row.slot]}
                            onConfigureProviders={onConfigureProviders}
                            onSelect={onModelChange[row.slot]}
                          />
                        );
                      })}
                    </div>
                  )}
                  {MODEL_ROWS.map((row) => (
                    <FormError
                      key={row.slot}
                      announce
                      message={
                        slotErrors[row.slot]
                          ? `${row.label}: ${slotErrors[row.slot]}`
                          : null
                      }
                    />
                  ))}
                </section>
              )}
              <div className="flex flex-col gap-3">
                <button
                  type="button"
                  className="flex w-fit items-center gap-1 text-sm font-bold"
                  aria-expanded={advancedOpen}
                  onClick={() => onAdvancedOpenChange(!advancedOpen)}
                >
                  Advanced
                  {advancedOpen ? (
                    <ChevronDown size="base" />
                  ) : (
                    <ChevronRight size="base" />
                  )}
                </button>
                {advancedOpen ? (
                  <div className="flex flex-col gap-1.5">
                    <div className="flex flex-wrap items-center gap-3">
                      <span className="text-sm">Wait before summarizing</span>
                      <div className="flex gap-1.5">
                        {TOPIC_SETUP_WAIT_MINUTES.map((minutes) => {
                          const selected = waitMinutes === minutes;
                          return (
                            <button
                              key={minutes}
                              type="button"
                              className={
                                selected
                                  ? "bg-primary text-primary-foreground border-primary rounded-full border px-3 py-1 text-sm"
                                  : "rounded-full border px-3 py-1 text-sm"
                              }
                              aria-pressed={selected}
                              onClick={() => onWaitMinutesChange(minutes)}
                            >
                              {minutes} min
                            </button>
                          );
                        })}
                      </div>
                    </div>
                    <p className="text-muted-foreground text-xs">
                      A trace is summarized once no new events arrive for this
                      long, so long-running traces aren&apos;t cut off.
                    </p>
                  </div>
                ) : null}
              </div>
            </>
          ) : null}
          {step === "traces" ? (
            <div className="flex flex-col gap-4">
              <TopicTraceFilterSection
                projectId={projectId}
                filters={filter}
                onFiltersChange={onFilterChange}
                model={traceFilter}
                description="Topics runs on trace-level. If this project traces several agents or AI applications, filter to one so the topic maps are specific to your use case. After first setup, you can add a map for each."
              />
              <TopicSliceFields.Sampling
                value={samplePercent}
                maxPercent={maxSamplePercent}
                onChange={onSamplePercentChange}
                dailyTraces={
                  pastCount.status === "ready" ? pastCount.dailyTraces : null
                }
                disabled={!canWrite}
                tooltip={`Share of new matching traces Topics analyzes once automatic processing is on. The first backfill runs on up to ${TOPIC_SETUP_BACKFILL_LIMIT.toLocaleString("en-US")} traces at any rate.`}
              />
            </div>
          ) : null}
          {step === "review" ? (
            <div className="flex flex-col gap-2.5">
              <div className="ph-no-capture mb-2.5">
                <TopicSliceFields.Section label="Name">
                  <Input
                    aria-label="Map name"
                    placeholder="e.g. Support agent"
                    value={name}
                    maxLength={100}
                    disabled={!canWrite}
                    onChange={(event) => onNameChange(event.target.value)}
                  />
                </TopicSliceFields.Section>
              </div>
              <ReviewRow
                label="Look for"
                onEdit={() => onEdit("questions")}
                lines={[
                  {
                    value: questions
                      .filter((question) => question.enabled)
                      .map((question) => question.name)
                      .join(" · "),
                  },
                ]}
              />
              <ReviewRow
                label="Models"
                onEdit={managedModels ? undefined : () => onEdit("questions")}
                lines={[
                  {
                    key: "Summaries",
                    value: summary?.model ?? "—",
                    mono: true,
                  },
                  {
                    key: "Embeddings",
                    value: embedding?.model ?? "—",
                    mono: true,
                  },
                  {
                    key: "Grouping",
                    value: clustering?.model ?? "—",
                    mono: true,
                  },
                ]}
              />
              <ReviewRow
                label="Traces"
                onEdit={() => onEdit("traces")}
                lines={[
                  {
                    value:
                      pastCount.status === "ready"
                        ? `${samplePercent}% sampling rate · ~${dailyEstimate(pastCount.dailyTraces, samplePercent)} new / day`
                        : `${samplePercent}% sampling rate`,
                  },
                  { value: backfillLine(pastCount) },
                ]}
              />
              {notice ? <Banner variant="warning">{notice}</Banner> : null}
              <div className="bg-light-blue text-dark-blue mt-1 flex flex-col gap-1.5 rounded-md px-4 py-2.5 text-sm">
                {pastCount.status !== "ready" || pastCount.matched > 0 ? (
                  <span className="flex items-center gap-2">
                    <Clock size="base" aria-hidden="true" />
                    First results from past traces in ~3–5 min
                  </span>
                ) : null}
                <span className="flex items-center gap-2">
                  <RefreshCw size="base" aria-hidden="true" />
                  New traces show up {waitMinutes} min after their last activity
                </span>
              </div>
              {costEstimate}
            </div>
          ) : null}
          {step === "review" && traceFilter.error && (
            <p className="text-destructive text-sm">{traceFilter.error}</p>
          )}
          {error ? <p className="text-destructive text-sm">{error}</p> : null}
        </div>
        {!viewerBlocked && (
          <div className="flex shrink-0 items-center justify-between border-t px-4 py-3">
            {step === "questions" ? (
              <span />
            ) : (
              <Button
                text="Back"
                variant="ghost"
                disabled={busy}
                onClick={onBack}
              />
            )}
            <div className="flex items-center gap-3">
              <Button
                text={step === "review" ? "Start analyzing" : "Next"}
                variant="primary"
                loading={busy}
                disabled={nextDisabled}
                onClick={needsConnection ? onConfigureProviders : onNext}
              />
            </div>
          </div>
        )}
      </div>
    </Dialog>
  );
}

function dailyEstimate(dailyTraces: number, samplePercent: number) {
  const perDay = (dailyTraces * samplePercent) / 100;
  if (perDay > 0 && perDay < 1) return "<1";
  return Math.round(perDay).toLocaleString("en-US");
}

function backfillLine(count: TopicSetupPastCount) {
  if (count.status === "loading") return "Counting past traces…";
  if (count.status === "error") return "Could not count past traces";
  if (count.matched === 0) return "No matching traces in the last 30 days";
  return `Runs on up to ${count.matched.toLocaleString("en-US")} recent traces that match your filters`;
}

function nextStepDisabled({
  busy,
  canLeaveQuestions,
  canStart,
  canWrite,
  filterValid,
  step,
}: {
  step: TopicSetupStep;
  busy: boolean;
  canWrite: boolean;
  canLeaveQuestions: boolean;
  canStart: boolean;
  filterValid: boolean;
}) {
  if (step === "questions") return busy || !canLeaveQuestions;
  if (step === "review") return !canStart;
  return busy || !canWrite || !filterValid;
}

function ModelRow({
  disabled,
  hint,
  label,
  model,
  onConfigureProviders,
  onSelect,
  providerGroups,
  recommended,
}: {
  disabled: boolean;
  hint?: string;
  label: string;
  model: JudgeModel | null;
  onConfigureProviders: () => void;
  onSelect: (model: JudgeModel) => void;
  providerGroups: Array<[string, string[]]>;
  recommended: boolean;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div className="grid gap-1 px-3 py-2 sm:grid-cols-[112px_minmax(0,1fr)] sm:items-center sm:gap-2 sm:py-1.5 sm:pr-1.5">
      <span className="flex items-center gap-1.5 text-sm">
        {label}
        {hint ? (
          <Tooltip label={hint}>
            {({ getTriggerProps }) => (
              <button
                type="button"
                {...getTriggerProps()}
                aria-label={`About ${label}`}
              >
                <Info aria-hidden size="sm" color="muted" />
              </button>
            )}
          </Tooltip>
        ) : null}
      </span>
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
          <button
            type="button"
            disabled={disabled}
            aria-label={`${label} model`}
            title={model ? `${model.provider} / ${model.model}` : undefined}
            className="hover:bg-muted data-[state=open]:bg-muted flex h-8 min-w-0 items-center justify-between gap-2 rounded-sm px-2.5 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <span className="flex min-w-0 items-center gap-2">
              <span
                title={model?.model}
                className={
                  model
                    ? "truncate font-mono text-xs"
                    : "text-muted-foreground truncate text-sm"
                }
              >
                {model?.model ?? "Select a model"}
              </span>
              {recommended ? (
                <Badge text="Recommended" color="success" size="sm" />
              ) : null}
            </span>
            <ChevronDown
              size="base"
              __rawClassName="text-muted-foreground shrink-0"
            />
          </button>
        </PopoverTrigger>
      </JudgeModelPicker>
    </div>
  );
}

function ReviewRow({
  label,
  lines,
  onEdit,
}: {
  label: string;
  lines: Array<{ key?: string; value: string; mono?: boolean }>;
  onEdit?: () => void;
}) {
  return (
    <div className="flex flex-col items-start gap-2 rounded-md border px-3.5 py-3 sm:grid sm:grid-cols-[120px_minmax(0,1fr)_auto] sm:items-center sm:gap-3">
      <span className="text-sm font-bold">{label}</span>
      <div className="flex w-full min-w-0 flex-col gap-1.5">
        {lines.map((line) => (
          <div
            key={`${line.key ?? ""}${line.value}`}
            className="flex min-w-0 items-baseline gap-1.5"
          >
            {line.key ? (
              <span className="text-muted-foreground shrink-0 text-xs">
                {line.key}
              </span>
            ) : null}
            <span
              className={
                line.mono
                  ? "min-w-0 truncate font-mono text-xs"
                  : "min-w-0 text-sm break-words"
              }
              title={line.mono ? line.value : undefined}
            >
              {line.value}
            </span>
          </div>
        ))}
      </div>
      {onEdit && (
        <Button text="Edit" variant="ghost" size="sm" onClick={onEdit} />
      )}
    </div>
  );
}

function AddConnectionCallout({ onAdd }: { onAdd: () => void }) {
  return (
    <Banner
      variant="warning"
      actions={[{ text: "Add connection", onClick: onAdd }]}
    >
      No AI connection in this project yet. Add one to choose models for
      analysis.
    </Banner>
  );
}

function AskAdminForConnection({ url }: { url: string }) {
  return (
    <Banner
      variant="info"
      icon={Lock}
      title="An admin needs to add an AI connection"
    >
      <p>
        You don&apos;t have permission to add one. Share this with an admin:
      </p>
      <div className="bg-background/60 mt-2 flex items-center gap-2 rounded-md py-1 pr-1 pl-3">
        <span className="min-w-0 flex-1 truncate font-mono text-xs" title={url}>
          {url}
        </span>
        <IconButton
          icon={Copy}
          label="Copy link"
          size="sm"
          onClick={() => copyTextToClipboard(url)}
        />
      </div>
    </Banner>
  );
}
