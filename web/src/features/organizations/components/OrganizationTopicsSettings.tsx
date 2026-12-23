import { zodResolver } from "@hookform/resolvers/zod";
import { useRef } from "react";
import { useForm, useWatch } from "react-hook-form";
import { z } from "zod";
import {
  organizationTopicsSettingsSchema,
  topicEmbeddingConfigSchema,
  topicsModelSettingsSchema,
  TOPICS_MODEL_SLOTS,
  type OrganizationTopicsSettings as Settings,
} from "@langfuse/shared/topics";
import { Banner } from "@/src/components/design-system/Banner/Banner";
import { Card } from "@/src/components/design-system/Card/Card";
import { ConfirmationDialogController } from "@/src/components/design-system/ConfirmationDialogController/ConfirmationDialogController";
import { Form } from "@/src/components/design-system/Form/Form";
import { InlineButton } from "@/src/components/design-system/InlineButton/InlineButton";
import { InlineErrorState } from "@/src/components/design-system/InlineErrorState/InlineErrorState";
import { Spinner } from "@/src/components/design-system/Spinner/Spinner";
import { Switch } from "@/src/components/design-system/Switch/Switch";
import Header from "@/src/components/layouts/header";
import { env } from "@/src/env.mjs";
import {
  createFieldError,
  useFormSubmission,
} from "@/src/features/form-validation/useFormSubmission";
import { useHasOrganizationAccess } from "@/src/features/rbac/utils/checkOrganizationAccess";
import {
  TOPIC_MODEL_ROWS,
  TopicModelRows,
} from "@/src/features/topics/TopicModelRows";
import {
  pickRecommendedTopicModel,
  topicProviderGroups,
  type TopicSetupConnection,
} from "@/src/features/topics/topic-setup-flow";
import { api, reportTrpcErrorWithoutToast } from "@/src/utils/api";

const formSchema = z
  .object({
    manageModels: z.boolean(),
    models: topicsModelSettingsSchema.extend({
      embeddingDimensions: z.string(),
    }),
    maxSamplingRate: z
      .string()
      .refine(
        (value) =>
          value === "" ||
          (/^\d+$/.test(value) && Number(value) >= 1 && Number(value) <= 100),
        "Use a whole percentage from 1 to 100.",
      ),
  })
  .superRefine(({ manageModels, models }, ctx) => {
    if (!manageModels) return;
    // Checked here too, so it reports alongside other field errors.
    const dimensions =
      topicsModelSettingsSchema.shape.embeddingDimensions.safeParse(
        Number(models.embeddingDimensions),
      );
    for (const issue of dimensions.error?.issues ?? [])
      ctx.addIssue({ ...issue, path: ["models", "embeddingDimensions"] });
  })
  .transform(({ manageModels, models, maxSamplingRate }) => ({
    models: manageModels
      ? { ...models, embeddingDimensions: Number(models.embeddingDimensions) }
      : null,
    maxSamplingRate:
      maxSamplingRate === "" ? null : Number(maxSamplingRate) / 100,
  }))
  .pipe(organizationTopicsSettingsSchema);

const projectNames = new Intl.ListFormat("en");
const MAX_NAMED_PROJECTS = 5;

function rebuildTitle(projects: string[]) {
  return `Change the embedding model for ${projects.length === 1 ? "1 project" : `${projects.length} projects`}?`;
}

function rebuildText(projects: string[]) {
  const more = projects.length - MAX_NAMED_PROJECTS;
  const names = projectNames.format([
    ...projects.slice(0, MAX_NAMED_PROJECTS),
    ...(more > 0 ? [`${more} more`] : []),
  ]);
  return `${names} already ${projects.length === 1 ? "has" : "have"} topics from another embedding model or size. Existing topics stay visible, but new traces won't be added until each map is rebuilt with new topics. Maps are rebuilt nightly once they have enough new traces.`;
}

function OrganizationTopicsForm({
  orgId,
  initial,
  connections,
}: {
  orgId: string;
  initial: Settings;
  connections: TopicSetupConnection[];
}) {
  const canWrite = useHasOrganizationAccess({
    organizationId: orgId,
    scope: "organizationLlmApiKeys:CUD",
  });
  const form = useForm<z.input<typeof formSchema>, undefined, Settings>({
    resolver: zodResolver(formSchema),
    defaultValues: {
      manageModels: initial.models !== null,
      models: {
        summary: initial.models?.summary ?? null,
        embedding: initial.models?.embedding ?? null,
        clustering: initial.models?.clustering ?? null,
        embeddingDimensions: String(
          initial.models?.embeddingDimensions ??
            topicEmbeddingConfigSchema.parse({}).embeddingDimensions,
        ),
      },
      maxSamplingRate:
        initial.maxSamplingRate === null
          ? ""
          : String(Math.round(initial.maxSamplingRate * 100)),
    },
  });
  const connectionSettingsUrl = `${window.location.origin}${env.NEXT_PUBLIC_BASE_PATH ?? ""}/organization/${orgId}/settings/llm-connections`;
  const managed = useWatch({ control: form.control, name: "manageModels" });
  const models = useWatch({ control: form.control, name: "models" });
  const modelErrors = form.formState.errors.models;
  const providerGroups = Object.fromEntries(
    TOPICS_MODEL_SLOTS.map((slot) => [
      slot,
      topicProviderGroups(
        connections,
        slot === "embedding" ? "embedding" : "chat",
        initial.models?.[slot],
      ),
    ]),
  ) as Record<(typeof TOPICS_MODEL_SLOTS)[number], Array<[string, string[]]>>;
  // Fills empty slots only, so a saved or picked model is never replaced.
  const preselectRecommendedModels = () => {
    for (const slot of TOPICS_MODEL_SLOTS)
      if (!form.getValues(`models.${slot}`))
        form.setValue(
          `models.${slot}`,
          pickRecommendedTopicModel(slot, providerGroups[slot]),
          { shouldDirty: true },
        );
  };
  const utils = api.useUtils();
  const save = api.organizationTopics.save.useMutation({
    onError: (error) =>
      reportTrpcErrorWithoutToast(error, "organizationTopics"),
    onSuccess: ({ saved }, { settings }) => {
      if (!saved) return;
      utils.organizationTopics.read.setData({ orgId }, settings);
      return utils.topics.modelSettings.invalidate();
    },
  });
  const openRebuildDialog = useRef<((projects: string[]) => void) | null>(null);
  const rebuildMaps = useRef(false);
  const submission = useFormSubmission(form, {
    area: "organizationTopics",
    fallbackError: "Couldn't save Topics settings. Try again.",
    fieldPaths: {
      "settings.models": "models",
      "settings.models.embeddingDimensions": "models.embeddingDimensions",
      "settings.maxSamplingRate": "maxSamplingRate",
    },
    onSubmit: async (settings) => {
      const { saved, projectsToRebuild } = await save.mutateAsync({
        orgId,
        settings,
        rebuildMaps: rebuildMaps.current,
      });
      if (saved) return;
      openRebuildDialog.current?.(projectsToRebuild);
      throw createFieldError(
        "models",
        "Not saved yet. Confirm the embedding model change to save.",
      );
    },
    onAfterSubmitSuccess: () => form.reset(form.getValues()),
  });

  return (
    <ConfirmationDialogController<string[]>
      noCapture
      variant="default"
      title={rebuildTitle}
      text={rebuildText}
      confirmLabel="Change and rebuild"
      onConfirm={async () => {
        rebuildMaps.current = true;
        await submission.handleSubmit();
        rebuildMaps.current = false;
      }}
    >
      {({ openDialog }) => {
        openRebuildDialog.current = openDialog;
        return (
          <Form
            onSubmit={submission.handleSubmit}
            actions={
              canWrite
                ? [
                    {
                      id: "save",
                      type: "submit",
                      text: "Save changes",
                      loading: submission.isSubmitting,
                      feedback: submission.submitFeedback,
                    },
                  ]
                : []
            }
          >
            <fieldset
              disabled={!canWrite || submission.isSubmitting}
              className="ph-no-capture flex min-w-0 flex-col gap-8"
            >
              <section>
                <Header title="Models" />
                <Card>
                  <div className="flex flex-col gap-5 p-4">
                    <p className="text-muted-foreground text-sm">
                      By default, each project chooses its own Topics models.
                      Turn this on to use the same organization models in every
                      project.
                    </p>
                    <Form.Field
                      control={form.control}
                      name="manageModels"
                      label="Manage models for all projects"
                    >
                      {(field) => (
                        <Switch
                          id={field.id}
                          aria-describedby={field.inputDescribedById}
                          checked={field.value}
                          onCheckedChange={(checked) => {
                            field.onChange(checked);
                            if (checked) preselectRecommendedModels();
                          }}
                        />
                      )}
                    </Form.Field>
                    {!managed && initial.models && (
                      <Banner variant="warning">
                        Saving will turn off automatic Topics processing in
                        projects. Each project must check its models and turn
                        processing back on.
                      </Banner>
                    )}
                    {managed && (
                      <div className="flex flex-col gap-4">
                        <p className="text-muted-foreground text-sm">
                          Choose all three models from your{" "}
                          <InlineButton
                            text="organization LLM connections"
                            href={connectionSettingsUrl}
                          />
                          .
                        </p>
                        <TopicModelRows
                          models={models}
                          disabled={!canWrite || submission.isSubmitting}
                          providerGroups={providerGroups}
                          onConfigureProviders={() =>
                            window.open(
                              connectionSettingsUrl,
                              "_blank",
                              "noopener,noreferrer",
                            )
                          }
                          onSelect={(slot, model) =>
                            form.setValue(`models.${slot}`, model, {
                              shouldDirty: true,
                              shouldValidate: form.formState.isSubmitted,
                            })
                          }
                          embeddingDimensions={{
                            value: models.embeddingDimensions,
                            onChange: (value) =>
                              form.setValue(
                                "models.embeddingDimensions",
                                value,
                                {
                                  shouldDirty: true,
                                  shouldValidate: form.formState.isSubmitted,
                                },
                              ),
                          }}
                        />
                        {TOPIC_MODEL_ROWS.map(({ slot, label }) => {
                          const message =
                            modelErrors?.[slot]?.message ??
                            (slot === "embedding"
                              ? modelErrors?.embeddingDimensions?.message
                              : undefined) ??
                            (initial.models &&
                            !initial.models[slot] &&
                            !models[slot]
                              ? "The saved connection is missing. Choose a replacement."
                              : undefined);
                          return (
                            <Form.Error
                              key={slot}
                              announce
                              message={message ? `${label}: ${message}` : null}
                            />
                          );
                        })}
                        <Form.Error
                          announce
                          message={form.formState.errors.models?.message}
                        />
                      </div>
                    )}
                  </div>
                </Card>
              </section>
              <section>
                <Header title="Live map limits" />
                <Card>
                  <div className="flex flex-col gap-5 p-4">
                    <p className="text-muted-foreground text-sm">
                      Live maps in every project sample at most this share of
                      matching traces. Saved map rates stay unchanged.
                    </p>
                    <Form.InputField
                      control={form.control}
                      name="maxSamplingRate"
                      label="Maximum sampling rate (%)"
                      type="number"
                      inputMode="numeric"
                      step="any"
                      placeholder="No organization limit"
                      description="Use a whole percentage from 1 to 100 for each live map. Leave blank for no limit."
                    />
                  </div>
                </Card>
              </section>
            </fieldset>
          </Form>
        );
      }}
    </ConfirmationDialogController>
  );
}

export function OrganizationTopicsSettings({ orgId }: { orgId: string }) {
  const settings = api.organizationTopics.read.useQuery(
    { orgId },
    { meta: { silentAllErrors: true } },
  );
  const connections = api.organizationLlmApiKey.all.useQuery(
    { orgId },
    { meta: { silentAllErrors: true } },
  );
  if (settings.isLoadingError || connections.isLoadingError) {
    return (
      <InlineErrorState
        message="Couldn't load organization Topics settings."
        onRetry={() => {
          settings.refetch();
          connections.refetch();
        }}
        isRetrying={settings.isFetching || connections.isFetching}
      />
    );
  }
  if (!settings.data || !connections.data) return <Spinner size="md" />;

  return (
    <OrganizationTopicsForm
      key={orgId}
      orgId={orgId}
      initial={settings.data}
      connections={connections.data.data}
    />
  );
}
