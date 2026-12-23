import {
  TOPICS_MODEL_SLOT_DETAILS,
  TOPICS_MODEL_SLOTS,
  type TopicsModelSettings,
} from "@langfuse/shared/topics";
import { Banner } from "@/src/components/design-system/Banner/Banner";
import { topicModelsReady } from "./topic-setup-flow";

export function ManagedTopicModels({
  models,
}: {
  models: TopicsModelSettings;
}) {
  return (
    <section className="ph-no-capture flex min-w-0 flex-col gap-2 text-sm">
      <h3 className="font-bold">Models</h3>
      <p className="text-muted-foreground">
        Your organization manages these models. Contact an organization admin to
        change them.
      </p>
      <dl className="divide-y rounded-md border">
        {TOPICS_MODEL_SLOTS.map((slot) => {
          const model = models[slot];
          return (
            <div
              key={slot}
              className="grid gap-1 px-3 py-2 sm:grid-cols-[140px_minmax(0,1fr)] sm:items-center"
            >
              <dt>{TOPICS_MODEL_SLOT_DETAILS[slot].label}</dt>
              <dd className="font-mono text-xs wrap-anywhere">
                {model ? `${model.provider} / ${model.model}` : "Unavailable"}
                {slot === "embedding" && model
                  ? ` · ${models.embeddingDimensions} dimensions`
                  : null}
              </dd>
            </div>
          );
        })}
      </dl>
      {!topicModelsReady(models) && (
        <Banner variant="warning">
          Ask an organization admin to restore the missing model connections
          before running Topics.
        </Banner>
      )}
    </section>
  );
}
