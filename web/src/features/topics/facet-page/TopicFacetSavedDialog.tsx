import { useId, useState } from "react";
import {
  TOPICS_MAX_FACETS_PER_MAP,
  type TopicRule,
} from "@langfuse/shared/topics";
import { Checkbox } from "@/src/components/design-system/Checkbox/Checkbox";
import { Dialog } from "@/src/components/design-system/Dialog/Dialog";
import { MultiSelectInput } from "@/src/components/design-system/fields/MultiSelectInput/MultiSelectInput";
import { Tabs } from "@/src/components/design-system/Tabs/Tabs";
import { useTopicCostEstimate } from "../TopicCostEstimate";
import { TopicCostEstimateCard } from "../TopicCostEstimateCard";
import { TopicsErrorMessage } from "../TopicsErrorMessage";

const BACKFILL_SIZES = [500, 1000, 2000] as const;
type BackfillSize = (typeof BACKFILL_SIZES)[number];

export type TopicFacetSavedSubmit = {
  ruleIds: string[];
  backfillTraces: BackfillSize | null;
};

/** After creating a facet: which maps include it, and whether recent traces get it too. */
export function TopicFacetSavedDialog({
  projectId,
  facet,
  fromRule,
  rules,
  submitting,
  error,
  onSubmit,
}: {
  projectId: string;
  facet: { id: string; name: string };
  /** The live map the page was opened from. */
  fromRule: TopicRule | undefined;
  rules: readonly TopicRule[];
  submitting: boolean;
  error: string | null;
  onSubmit: (submit: TopicFacetSavedSubmit) => void;
}) {
  const canAttach = (rule: TopicRule) =>
    !rule.facetIds.includes(facet.id) &&
    new Set(rule.facetIds).size < TOPICS_MAX_FACETS_PER_MAP;
  const [ruleIds, setRuleIds] = useState<string[]>(() =>
    fromRule && canAttach(fromRule) ? [fromRule.id] : [],
  );
  const options = rules
    .filter(
      (rule) => !rule.facetIds.includes(facet.id) || ruleIds.includes(rule.id),
    )
    .map((rule) => {
      const count = new Set(rule.facetIds).size;
      const status = rule.enabled === false ? "Paused" : "Active";
      const label = rule.id === fromRule?.id ? "Current map" : status;
      return {
        value: rule.id,
        label: rule.name,
        secondaryLabel: `${label} · ${count}/${TOPICS_MAX_FACETS_PER_MAP} facets`,
        // A map that filled up while the dialog was open can still be removed.
        disabled:
          count >= TOPICS_MAX_FACETS_PER_MAP && !ruleIds.includes(rule.id),
      };
    });
  const [backfill, setBackfill] = useState(true);
  const [traces, setTraces] = useState<BackfillSize>(1000);
  const selected = rules.filter((rule) => ruleIds.includes(rule.id));
  // Paused maps are not backfilled; they pick the facet up once resumed.
  const backfilled = selected.filter((rule) => rule.enabled !== false);
  const sample = backfilled[0];
  const forecast = useTopicCostEstimate({
    projectId,
    filter: sample?.filter ?? [],
    // A backfilled trace is summarized for every facet of its maps.
    facetIds: [
      ...new Set([facet.id, ...backfilled.flatMap((rule) => rule.facetIds)]),
    ],
    source: "edit_map",
  });
  const mapsId = useId();
  const backfillId = useId();

  return (
    <Dialog
      title="Facet saved"
      description={`Choose which live maps should include “${facet.name}”.`}
      size="md"
      closeLabel="Save for later"
      actions={[
        {
          label: "Add to maps",
          disabled: ruleIds.length === 0 || !selected.every(canAttach),
          loading: submitting,
          onClick: () =>
            onSubmit({ ruleIds, backfillTraces: backfill ? traces : null }),
        },
      ]}
    >
      <Dialog.Body separators="both">
        <div className="ph-no-capture flex flex-col gap-6 text-sm">
          <section className="flex flex-col gap-2">
            <label htmlFor={mapsId} className="font-bold">
              Add to live maps
            </label>
            <MultiSelectInput
              id={mapsId}
              value={ruleIds}
              options={options}
              onValueChange={setRuleIds}
              placeholder="Select live maps"
              selectedLabel={
                ruleIds.length === 1
                  ? (options.find((option) => option.value === ruleIds[0])
                      ?.label ?? "1 map")
                  : `${ruleIds.length} maps`
              }
              searchPlaceholder="Search maps"
              emptyMessage="No live maps"
            />
          </section>
          <section className="flex items-start gap-2">
            <span className="flex h-5 items-center">
              <Checkbox
                id={backfillId}
                checked={backfill}
                onCheckedChange={(checked) => setBackfill(checked === true)}
              />
            </span>
            <div className="flex min-w-0 flex-1 flex-col gap-2">
              <label
                htmlFor={backfillId}
                className="flex cursor-pointer flex-col gap-1"
              >
                <span>Also summarize recent traces</span>
                <span className="text-muted-foreground text-xs">
                  Uses your summary model. Each map uses its own filters and
                  rebuilds in about an hour, so the facet shows up without
                  waiting for new traces.
                </span>
              </label>
              {backfill && backfilled.length < selected.length && (
                <span className="text-muted-foreground text-xs">
                  Paused maps are not backfilled. They summarize new traces with
                  this facet once resumed.
                </span>
              )}
              {backfill && (
                <>
                  <span className="text-muted-foreground flex flex-wrap items-center gap-2 text-xs">
                    Last
                    <Tabs
                      value={String(traces)}
                      onValueChange={(next) =>
                        setTraces(Number(next) as BackfillSize)
                      }
                    >
                      <Tabs.List
                        variant="inset"
                        size="sm"
                        aria-label="Traces to summarize"
                      >
                        {BACKFILL_SIZES.map((size) => (
                          <Tabs.Trigger
                            key={size}
                            value={String(size)}
                            label={size.toLocaleString()}
                          />
                        ))}
                      </Tabs.List>
                    </Tabs>
                    traces
                  </span>
                  {sample && (
                    <TopicCostEstimateCard
                      {...forecast}
                      newTraces={traces}
                      newTracesPeriod="for this backfill"
                    />
                  )}
                </>
              )}
            </div>
          </section>
        </div>
        {error && <TopicsErrorMessage message={error} />}
      </Dialog.Body>
    </Dialog>
  );
}
