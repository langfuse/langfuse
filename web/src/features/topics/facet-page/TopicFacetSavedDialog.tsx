import { useId, useState, type ReactNode } from "react";
import { type TopicRule } from "@langfuse/shared/topics";
import { Checkbox } from "@/src/components/design-system/Checkbox/Checkbox";
import { Dialog } from "@/src/components/design-system/Dialog/Dialog";
import { RadioGroup } from "@/src/components/design-system/RadioGroup/RadioGroup";
import { Tabs } from "@/src/components/design-system/Tabs/Tabs";
import { cn } from "@/src/utils/tailwind";
import { useTopicCostEstimate } from "../TopicCostEstimate";
import { TopicCostEstimateCard } from "../TopicCostEstimateCard";
import { TopicsErrorMessage } from "../TopicsErrorMessage";

type Scope = "this" | "other" | "new";
const BACKFILL_SIZES = [500, 1000, 2000] as const;
type BackfillSize = (typeof BACKFILL_SIZES)[number];

export type TopicFacetSavedSubmit =
  | { scope: "maps"; ruleIds: string[]; backfillTraces: BackfillSize | null }
  | { scope: "new" };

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
  const others = rules.filter(
    (rule) => rule.id !== fromRule?.id && !rule.facetIds.includes(facet.id),
  );
  const [scope, setScope] = useState<Scope>(fromRule ? "this" : "other");
  const [picked, setPicked] = useState<string[]>([]);
  const [backfill, setBackfill] = useState(true);
  const [traces, setTraces] = useState<BackfillSize>(1000);
  const ruleIds = selectedRuleIds(scope, fromRule, picked);
  const sample = rules.find((rule) => rule.id === ruleIds[0]);
  const forecast = useTopicCostEstimate({
    projectId,
    filter: sample?.filter ?? [],
    facetIds: [facet.id],
    source: "edit_map",
  });
  const primary = primaryLabel(scope, ruleIds.length);

  return (
    <Dialog
      title="Facet saved"
      description={`Choose which maps should include “${facet.name}”.`}
      size="lg"
      closeLabel="Save for later"
      actions={[
        {
          label: primary,
          disabled: scope !== "new" && ruleIds.length === 0,
          loading: submitting,
          onClick: () =>
            onSubmit(
              scope === "new"
                ? { scope: "new" }
                : {
                    scope: "maps",
                    ruleIds,
                    backfillTraces: backfill ? traces : null,
                  },
            ),
        },
      ]}
    >
      <Dialog.Body separators="both">
        <div className="ph-no-capture grid grid-cols-1 gap-6 text-sm md:grid-cols-[3fr_2fr]">
          <section className="flex flex-col gap-2">
            <h3 className="font-bold">Add to a topic map</h3>
            <RadioGroup
              aria-label="Add to a topic map"
              value={scope}
              onValueChange={(next) => setScope(next as Scope)}
            >
              {fromRule && (
                <Option
                  value="this"
                  selected={scope === "this"}
                  title={`Add to live map “${fromRule.name}”`}
                  body="The map you came from. New traces and refits of this map include the facet."
                />
              )}
              <Option
                value="other"
                selected={scope === "other"}
                title={fromRule ? "Add to other maps" : "Add to live maps"}
                body="Pick one or more existing live maps."
              >
                {scope === "other" && (
                  <span className="flex flex-col divide-y rounded-md border">
                    {others.length === 0 && (
                      <span className="text-muted-foreground px-3 py-2 text-xs">
                        No other live maps.
                      </span>
                    )}
                    {others.map((rule) => (
                      <label
                        key={rule.id}
                        className="flex cursor-pointer items-center gap-2 px-3 py-2"
                      >
                        <Checkbox
                          checked={picked.includes(rule.id)}
                          onCheckedChange={(checked) =>
                            setPicked((current) =>
                              checked === true
                                ? [...current, rule.id]
                                : current.filter((id) => id !== rule.id),
                            )
                          }
                        />
                        <span
                          className="min-w-0 flex-1 truncate"
                          title={rule.name}
                        >
                          {rule.name}
                        </span>
                        <span className="text-muted-foreground text-xs">
                          {rule.enabled === false ? "Paused" : "Active"} ·{" "}
                          {rule.facetIds.length}{" "}
                          {rule.facetIds.length === 1 ? "facet" : "facets"}
                        </span>
                      </label>
                    ))}
                  </span>
                )}
              </Option>
              <Option
                value="new"
                selected={scope === "new"}
                title="Create a new live map"
                body="Set a name, trace filter and sampling for a map that starts with this facet."
              />
            </RadioGroup>
          </section>
          {scope !== "new" && (
            <section className="flex flex-col gap-2">
              <h3 className="font-bold">Existing traces</h3>
              <label className="flex cursor-pointer items-start gap-2">
                <Checkbox
                  checked={backfill}
                  onCheckedChange={(checked) => setBackfill(checked === true)}
                />
                <span className="flex flex-col gap-1">
                  <span>Also summarize recent traces</span>
                  <span className="text-muted-foreground text-xs">
                    Uses your summary model. Each map uses its own filters and
                    rebuilds in about an hour, so the facet shows up without
                    waiting for new traces.
                  </span>
                </span>
              </label>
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
            </section>
          )}
        </div>
        {error && <TopicsErrorMessage message={error} />}
      </Dialog.Body>
    </Dialog>
  );
}

/** One radio card with a title, an explanation and optional details. */
function Option({
  value,
  selected,
  title,
  body,
  children,
}: {
  value: Scope;
  selected: boolean;
  title: string;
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
      <span className="flex min-w-0 flex-1 flex-col gap-1.5">
        <span className="font-bold">{title}</span>
        <span className="text-muted-foreground text-xs">{body}</span>
        {children}
      </span>
    </label>
  );
}

function selectedRuleIds(
  scope: Scope,
  fromRule: TopicRule | undefined,
  picked: string[],
): string[] {
  if (scope === "this") return fromRule ? [fromRule.id] : [];
  return scope === "other" ? picked : [];
}

function primaryLabel(scope: Scope, maps: number): string {
  if (scope === "new") return "Continue to new map";
  return maps > 1 ? `Add to ${maps} maps` : "Add to map";
}
