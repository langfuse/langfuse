import { useId, type ReactNode } from "react";
import { useForm } from "react-hook-form";
import { Checkbox } from "@/src/components/design-system/Checkbox/Checkbox";
import { Dialog } from "@/src/components/design-system/Dialog/Dialog";
import { RadioGroup } from "@/src/components/design-system/RadioGroup/RadioGroup";
import { Tabs } from "@/src/components/design-system/Tabs/Tabs";
import { Tag } from "@/src/components/design-system/Tag/Tag";
import { cn } from "@/src/utils/tailwind";
import {
  TopicCostEstimateCard,
  type TopicCostForecast,
} from "./TopicCostEstimateCard";
import { TopicsErrorMessage } from "./TopicsErrorMessage";

const TOPIC_BACKFILL_SIZES = [500, 1000, 2000] as const;
const MAX_TRACES_PER_MAP = 1000;
type TopicBackfillSize = (typeof TOPIC_BACKFILL_SIZES)[number];

type UpdateForm = {
  facetIds: string[];
  mode: "going_forward" | "backfill";
  traces: TopicBackfillSize;
};

type TopicFacetUpdateSubmit =
  | { facetIds: string[]; mode: "going_forward" }
  | { facetIds: string[]; mode: "backfill"; backfillTraces: TopicBackfillSize };

type TopicFacetUpdateDialogViewProps = {
  updates: readonly {
    facetId: string;
    name: string;
    latestVersion: number;
    changes: readonly string[];
  }[];
  /** Live maps that use an updated facet, with their filters as readable text. */
  maps: readonly {
    id: string;
    name: string;
    facetIds: readonly string[];
    filters: readonly string[];
  }[];
  /** Automatic processing is on, which a backfill needs. */
  processingOn: boolean;
  /** The shared cost estimate, priced for the backfill's traces; null without a map to sample. */
  costEstimate: TopicCostForecast | null;
  submitting: boolean;
  error: string | null;
  onSubmit: (update: TopicFacetUpdateSubmit) => void;
};

/** Offers newer built-in facet versions: why to update, and going forward or with a backfill. */
export function TopicFacetUpdateDialogView({
  updates,
  maps,
  processingOn,
  costEstimate,
  submitting,
  error,
  onSubmit,
}: TopicFacetUpdateDialogViewProps) {
  const form = useForm<UpdateForm>({
    defaultValues: {
      facetIds: updates.map((update) => update.facetId),
      mode: "backfill",
      traces: 1000,
    },
  });
  const { facetIds: selected, mode: chosenMode, traces } = form.watch();
  const single = updates.length === 1 ? updates[0] : null;
  const title = single
    ? `Update ${single.name} to v${single.latestVersion}`
    : `Update ${updates.length} built-in facets`;
  // Mirrors the server: only maps using a selected facet, at most 1,000 traces each.
  const shownMaps = maps.filter((map) =>
    map.facetIds.some((id) => selected.includes(id)),
  );
  const perMap = Math.min(
    MAX_TRACES_PER_MAP,
    Math.floor(traces / Math.max(1, shownMaps.length)),
  );
  const backfillTraces = perMap * shownMaps.length;
  const canBackfill = processingOn && shownMaps.length > 0;
  // Without processing or a live map using the selection there is nothing to backfill.
  const mode = canBackfill ? chosenMode : "going_forward";

  return (
    <Dialog
      title={title}
      size="md"
      actions={[
        {
          label:
            mode === "backfill"
              ? `Update and backfill ${backfillTraces.toLocaleString()} traces`
              : "Update",
          disabled: selected.length === 0,
          loading: submitting,
          onClick: () => {
            form
              .handleSubmit((values) =>
                onSubmit(
                  mode === "backfill"
                    ? {
                        facetIds: values.facetIds,
                        mode: "backfill",
                        backfillTraces: values.traces,
                      }
                    : { facetIds: values.facetIds, mode: "going_forward" },
                ),
              )()
              .catch(() => undefined);
          },
        },
      ]}
    >
      <Dialog.Body separators="both">
        <div className="ph-no-capture flex flex-col gap-5 text-sm">
          <section className="flex flex-col gap-3">
            <h3 className="font-bold">
              {single ? "Why update" : "Select facets to update"}
            </h3>
            {updates.map((update) => (
              <div key={update.facetId} className="flex flex-col gap-1.5">
                {!single && (
                  <label className="flex cursor-pointer items-center gap-2 font-bold">
                    <Checkbox
                      checked={selected.includes(update.facetId)}
                      onCheckedChange={(checked) =>
                        form.setValue(
                          "facetIds",
                          checked === true
                            ? [...selected, update.facetId]
                            : selected.filter((id) => id !== update.facetId),
                        )
                      }
                    />
                    {update.name} v{update.latestVersion}
                  </label>
                )}
                <ul className="text-muted-foreground list-disc pl-5">
                  {update.changes.map((change) => (
                    <li key={change}>{change}</li>
                  ))}
                </ul>
              </div>
            ))}
          </section>

          <section className="flex flex-col gap-2">
            <h3 className="font-bold">
              How should your maps switch?{" "}
              <span className="text-muted-foreground font-normal">
                {shownMaps.length === 1
                  ? "1 live map uses this"
                  : `${shownMaps.length} live maps use this`}
              </span>
            </h3>
            <RadioGroup
              value={mode}
              onValueChange={(next) =>
                form.setValue("mode", next as UpdateForm["mode"])
              }
            >
              <Option
                value="going_forward"
                selected={mode === "going_forward"}
                title="Going forward"
                meta="No extra cost"
                body="New traces use the new version. Maps keep their current topics until enough new summaries exist, usually within a day on busy projects."
              />
              {canBackfill && (
                <Option
                  value="backfill"
                  selected={mode === "backfill"}
                  title="Going forward and backfill recent traces"
                  meta="Uses your summary model"
                  body="Also re-summarizes recent traces with the new facet version. Each map uses its own filters and rebuilds in about an hour."
                >
                  <span className="text-muted-foreground flex flex-wrap items-center gap-2 text-xs">
                    Last
                    <Tabs
                      value={String(traces)}
                      onValueChange={(next) => {
                        form.setValue("mode", "backfill");
                        form.setValue(
                          "traces",
                          Number(next) as TopicBackfillSize,
                        );
                      }}
                    >
                      <Tabs.List
                        variant="inset"
                        size="sm"
                        aria-label="Traces to backfill"
                      >
                        {TOPIC_BACKFILL_SIZES.map((size) => (
                          <Tabs.Trigger
                            key={size}
                            value={String(size)}
                            label={size.toLocaleString()}
                          />
                        ))}
                      </Tabs.List>
                    </Tabs>
                    traces, up to {perMap.toLocaleString()} per map
                  </span>
                  <span className="flex flex-col gap-1.5 rounded-md border px-2.5 py-2">
                    {shownMaps.map((map) => (
                      <span
                        key={map.id}
                        className="flex flex-wrap items-center gap-1.5 text-xs"
                      >
                        <span className="text-foreground font-bold">
                          {map.name}
                        </span>
                        {map.filters.length === 0 ? (
                          <Tag text="All traces" />
                        ) : (
                          map.filters.map((filter) => (
                            <Tag key={filter} text={filter} />
                          ))
                        )}
                      </span>
                    ))}
                  </span>
                  {costEstimate && mode === "backfill" && (
                    <TopicCostEstimateCard
                      {...costEstimate}
                      newTraces={backfillTraces}
                      newTracesPeriod="for this backfill"
                    />
                  )}
                </Option>
              )}
            </RadioGroup>
          </section>

          <p className="text-muted-foreground text-xs">
            Topics are rebuilt either way, so topic names can change. Snapshots
            keep their version.
          </p>
          {error && <TopicsErrorMessage message={error} />}
        </div>
      </Dialog.Body>
    </Dialog>
  );
}

/** One radio choice with a title, a cost hint and an explanation. */
function Option({
  value,
  selected,
  title,
  meta,
  body,
  children,
}: {
  value: string;
  selected: boolean;
  title: string;
  meta: string;
  body: string;
  children?: ReactNode;
}) {
  const id = useId();
  return (
    <label
      htmlFor={id}
      className={cn(
        "hover:bg-accent/50 flex cursor-pointer items-start gap-2.5 rounded-md border p-3",
        selected && "border-primary bg-primary/5",
      )}
    >
      <span className="mt-0.5">
        <RadioGroup.Item id={id} value={value} />
      </span>
      <span className="flex min-w-0 flex-col gap-1.5">
        <span className="flex items-center gap-2">
          <span className="font-bold">{title}</span>
          <span className="text-muted-foreground text-xs">{meta}</span>
        </span>
        <span className="text-muted-foreground text-xs">{body}</span>
        {children}
      </span>
    </label>
  );
}
