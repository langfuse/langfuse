import { zodResolver } from "@hookform/resolvers/zod";
import { useForm, useWatch } from "react-hook-form";
import { z } from "zod";
import {
  organizationTopicsSettingsSchema,
  topicEmbeddingConfigSchema,
  topicsModelSettingsSchema,
  TOPICS_MAX_EMBEDDING_DIMENSIONS,
  TOPICS_MIN_EMBEDDING_DIMENSIONS,
  TOPICS_MODEL_SLOT_DETAILS,
  TOPICS_MODEL_SLOTS,
  TOPICS_SNAPSHOT_SUMMARIZE_MAX_TRACES,
  type OrganizationTopicsSettings as Settings,
} from "@langfuse/shared/topics";
import { Banner } from "@/src/components/design-system/Banner/Banner";
import { Form } from "@/src/components/design-system/Form/Form";
import { InlineErrorState } from "@/src/components/design-system/InlineErrorState/InlineErrorState";
import { Spinner } from "@/src/components/design-system/Spinner/Spinner";
import { Switch } from "@/src/components/design-system/Switch/Switch";
import { SelectInput } from "@/src/components/design-system/fields/SelectInput/SelectInput";
import Header from "@/src/components/layouts/header";
import { useFormSubmission } from "@/src/features/form-validation/useFormSubmission";
import { useHasOrganizationAccess } from "@/src/features/rbac/utils/checkOrganizationAccess";
import {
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
    maxSampling: z.string(),
    requireFilter: z.boolean(),
    maxSnapshotTraces: z.string(),
  })
  .transform(
    ({
      manageModels,
      models,
      maxSampling,
      requireFilter,
      maxSnapshotTraces,
    }) => ({
      models: manageModels
        ? { ...models, embeddingDimensions: Number(models.embeddingDimensions) }
        : null,
      maxSampling: maxSampling === "" ? null : Number(maxSampling) / 100,
      requireFilter,
      maxSnapshotTraces:
        maxSnapshotTraces === "" ? null : Number(maxSnapshotTraces),
    }),
  )
  .pipe(organizationTopicsSettingsSchema);

function modelOption(provider: string, model: string) {
  return {
    value: JSON.stringify([provider, model]),
    label: `${provider} / ${model}`,
    selection: { provider, model },
  };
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
      maxSampling:
        initial.maxSampling === null
          ? ""
          : String(Math.round(initial.maxSampling * 100)),
      requireFilter: initial.requireFilter,
      maxSnapshotTraces: String(initial.maxSnapshotTraces ?? ""),
    },
  });
  const managed = useWatch({ control: form.control, name: "manageModels" });
  const utils = api.useUtils();
  const save = api.organizationTopics.save.useMutation({
    onError: (error) =>
      reportTrpcErrorWithoutToast(error, "organizationTopics"),
    onSuccess: (_, { settings }) => {
      utils.organizationTopics.read.setData({ orgId }, settings);
      return utils.topics.modelSettings.invalidate();
    },
  });
  const submission = useFormSubmission(form, {
    area: "organizationTopics",
    fallbackError: "Couldn't save Topics settings. Try again.",
    fieldPaths: {
      "settings.models": "models",
      "settings.models.embeddingDimensions": "models.embeddingDimensions",
      "settings.maxSampling": "maxSampling",
      "settings.maxSnapshotTraces": "maxSnapshotTraces",
    },
    onSubmit: (settings) => save.mutateAsync({ orgId, settings }),
    onAfterSubmitSuccess: () => form.reset(form.getValues()),
  });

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
        className="ph-no-capture flex min-w-0 flex-col gap-5"
      >
        <Form.Field
          control={form.control}
          name="manageModels"
          label="Manage models for all projects"
          description="Use organization models instead of project models for Topics. Turn this off to let each project choose its own models."
        >
          {(field) => (
            <Switch
              id={field.id}
              aria-describedby={field.inputDescribedById}
              checked={field.value}
              onCheckedChange={field.onChange}
            />
          )}
        </Form.Field>
        {!managed && initial.models && (
          <Banner variant="warning">
            Saving will turn off automatic Topics processing in projects. Each
            project must check its models and turn processing back on.
          </Banner>
        )}
        {managed && (
          <div className="flex flex-col gap-4">
            <p className="text-muted-foreground text-sm">
              Choose all three models from your{" "}
              <a
                className="text-link hover:text-link-hover underline underline-offset-2"
                href={`/organization/${orgId}/settings/llm-connections`}
                target="_blank"
                rel="noopener noreferrer"
              >
                organization LLM connections
              </a>
              .
            </p>
            {TOPICS_MODEL_SLOTS.map((slot) => {
              const options = topicProviderGroups(
                connections,
                slot === "embedding" ? "embedding" : "chat",
                initial.models?.[slot],
              ).flatMap(([provider, models]) =>
                models.map((model) => modelOption(provider, model)),
              );
              return (
                <Form.Field
                  key={slot}
                  control={form.control}
                  name={`models.${slot}`}
                  label={TOPICS_MODEL_SLOT_DETAILS[slot].label}
                  description={
                    initial.models?.[slot] === null
                      ? "The saved connection is missing. Choose a replacement."
                      : undefined
                  }
                  required
                >
                  {(field) => (
                    <SelectInput
                      id={field.id}
                      ref={field.ref}
                      aria-describedby={field.inputDescribedById}
                      noCapture
                      options={options}
                      placeholder={
                        field.value
                          ? "Connection missing. Select another model."
                          : "Select a model"
                      }
                      emptyMessage="No matching models in organization connections."
                      search={{ placeholder: "Search models" }}
                      value={
                        field.value
                          ? modelOption(field.value.provider, field.value.model)
                              .value
                          : ""
                      }
                      onValueChange={(value) =>
                        field.onChange(
                          options.find((option) => option.value === value)
                            ?.selection,
                        )
                      }
                    />
                  )}
                </Form.Field>
              );
            })}
            <Form.InputField
              control={form.control}
              name="models.embeddingDimensions"
              label="Embedding dimensions"
              type="number"
              min={TOPICS_MIN_EMBEDDING_DIMENSIONS}
              max={TOPICS_MAX_EMBEDDING_DIMENSIONS}
              required
              description="Choose a size supported by the embedding model. Existing embeddings must use the same model and dimensions."
            />
            <Form.Error
              announce
              message={form.formState.errors.models?.message}
            />
          </div>
        )}
        <div className="border-t pt-5">
          <h3 className="text-sm font-bold">Project limits</h3>
          <p className="text-muted-foreground text-sm">
            Limits apply even when projects choose their own models. Clear a
            number to remove that limit.
          </p>
        </div>
        <Form.InputField
          control={form.control}
          name="maxSampling"
          label="Maximum live sampling (%)"
          type="number"
          min={1}
          max={100}
          step={1}
          placeholder="No organization limit"
          description="Use a whole percentage from 1 to 100 for each live map."
        />
        <Form.Field
          control={form.control}
          name="requireFilter"
          label="Require a filter on every live map"
        >
          {(field) => (
            <Switch
              id={field.id}
              checked={field.value}
              onCheckedChange={field.onChange}
            />
          )}
        </Form.Field>
        <Form.InputField
          control={form.control}
          name="maxSnapshotTraces"
          label="Maximum new summaries per snapshot"
          type="number"
          min={1}
          max={TOPICS_SNAPSHOT_SUMMARIZE_MAX_TRACES}
          step={1}
          placeholder="No organization limit"
          description={`Enter 1 to ${TOPICS_SNAPSHOT_SUMMARIZE_MAX_TRACES.toLocaleString("en-US")}. Reused summaries don't count toward this limit.`}
        />
      </fieldset>
    </Form>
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
    <div className="max-w-xl">
      <Header title="Topics" />
      <OrganizationTopicsForm
        key={orgId}
        orgId={orgId}
        initial={settings.data}
        connections={connections.data.data}
      />
    </div>
  );
}
