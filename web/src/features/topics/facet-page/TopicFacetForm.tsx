import { cn } from "@/src/utils/tailwind";
import { ChevronDown } from "@langfuse/icons";
import { Button } from "@/src/components/design-system/Button/Button";
import { DropdownMenu } from "@/src/components/design-system/DropdownMenu/DropdownMenu";
import { Input } from "@/src/components/design-system/fields/Input/Input";
import { Textarea } from "@/src/components/design-system/fields/Textarea/Textarea";
import { RadioGroup } from "@/src/components/design-system/RadioGroup/RadioGroup";
import { Stepper } from "@/src/components/design-system/Stepper/Stepper";
import { Tabs } from "@/src/components/design-system/Tabs/Tabs";
import { CodeMirrorEditor } from "@/src/components/editor/CodeMirrorEditor";
import { InAppAgentTopicFacetComposer } from "@/src/features/in-app-agent/components/InAppAgentTopicFacetComposer";
import { InAppAgentTopicFacetImproveButton } from "@/src/features/in-app-agent/components/InAppAgentTopicFacetImproveButton";
import { type HaloComposerState } from "@/src/features/in-app-agent/lib/useHaloComposer";
import { TopicFacetLabelTable } from "./TopicFacetLabelTable";
import { type FacetDraft } from "./topic-facet-draft";

export type CopyFromFacet = { id: string; name: string; kind: string };

type TopicFacetFormProps = {
  draft: FacetDraft;
  onChange: (draft: FacetDraft) => void;
  /** Built-in facets only change their label display; viewers change nothing. */
  editable: "all" | "config" | "none";
  /** New facets can be named; existing ones keep their name. */
  isNew: boolean;
  /** Shows the Halo prompt field, disabled with AI features off; left out when the assistant is unavailable. */
  halo?: HaloComposerState;
  /** Shows Improve with Halo beside the instructions title of an existing facet. */
  improveWithHalo?: {
    halo: HaloComposerState;
    facet: { id: string; name: string; version: number };
  };
  copyFrom?: {
    facets: CopyFromFacet[];
    copiedFrom: string | null;
    onPick: (facetId: string | null) => void;
  };
  labelError: string | null;
  nameError: string | null;
};

const OUTPUTS = [
  {
    value: "summary",
    title: "A summary",
    tag: "Default",
    description:
      "Topics are discovered from the summaries across all traces. Use this when you do not know the categories yet.",
  },
  {
    value: "label",
    title: "A summary and a label",
    tag: null,
    description:
      "Each trace also gets one of your labels. Use this when you already think in fixed categories, such as sentiment or severity.",
  },
] as const;

/** A facet's instructions, output and name, as numbered steps. */
export function TopicFacetForm({
  draft,
  onChange,
  editable,
  isNew,
  halo,
  improveWithHalo,
  copyFrom,
  labelError,
  nameError,
}: TopicFacetFormProps) {
  const set = (patch: Partial<FacetDraft>) => onChange({ ...draft, ...patch });
  const definitionLocked = editable !== "all";
  const configLocked = editable === "none";
  const labelNames = draft.options
    .map((option) => option.value.trim())
    .filter(Boolean);

  return (
    <div className="ph-no-capture flex flex-col gap-6">
      {halo && (
        <section className="bg-muted/40 flex flex-col gap-2 rounded-md border p-4">
          <h3 className="text-sm font-bold">Draft with Halo</h3>
          <p className="text-muted-foreground text-sm">
            Describe what you want to learn from your traces. Halo drafts the
            instructions, suggests whether labels make sense, and can test the
            facet on relevant traces.
          </p>
          <InAppAgentTopicFacetComposer
            halo={halo}
            onSubmitted={() => undefined}
          />
        </section>
      )}

      <div className="flex flex-col">
        <Stepper
          number={1}
          size="md"
          title="Instructions"
          isCollapsible={false}
          headerEnd={
            copyFrom && !definitionLocked ? (
              <div className="flex flex-1 justify-end">
                <DropdownMenu
                  title="Copy from a facet"
                  width="wide"
                  items={copyFrom.facets.map((facet) => ({
                    type: "item" as const,
                    id: facet.id,
                    title: facet.name,
                    description: facet.kind,
                    onClick: () => copyFrom.onPick(facet.id),
                  }))}
                  footerItems={[
                    {
                      type: "item",
                      id: "clear",
                      title: "Clear form",
                      onClick: () => copyFrom.onPick(null),
                    },
                  ]}
                >
                  {({ getTriggerProps }) => (
                    <span {...getTriggerProps()} className="inline-flex">
                      <Button
                        text={
                          copyFrom.copiedFrom
                            ? `Copied from ${copyFrom.copiedFrom}`
                            : "Copy from a facet"
                        }
                        icon={ChevronDown}
                        variant="outline"
                        size="sm"
                      />
                    </span>
                  )}
                </DropdownMenu>
              </div>
            ) : (
              improveWithHalo && (
                <div className="flex flex-1 justify-end">
                  <InAppAgentTopicFacetImproveButton {...improveWithHalo} />
                </div>
              )
            )
          }
        >
          <div className="flex flex-col gap-2 pt-2">
            <p className="text-muted-foreground text-sm">
              What to summarize for each trace. Topics groups these summaries,
              so describe a pattern, not the specific user.
            </p>
            <CodeMirrorEditor
              mode="text"
              value={draft.prompt}
              editable={!definitionLocked}
              minHeight={200}
              maxHeight={480}
              placeholder="Describe whether and why the user needed a human, focusing on the root cause."
              onChange={(prompt) => set({ prompt })}
            />
          </div>
        </Stepper>

        <Stepper number={2} size="md" title="Output" isCollapsible={false}>
          <div className="flex flex-col gap-4 pt-2">
            <RadioGroup
              aria-label="Output"
              value={draft.withLabels ? "label" : "summary"}
              onValueChange={(value) => set({ withLabels: value === "label" })}
            >
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {OUTPUTS.map((output) => (
                  <label
                    key={output.value}
                    className={cn(
                      "hover:bg-accent flex cursor-pointer flex-col gap-1.5 rounded-md border p-3 text-sm",
                      draft.withLabels === (output.value === "label") &&
                        "border-primary bg-primary/5",
                    )}
                  >
                    <span className="flex items-center gap-2">
                      <RadioGroup.Item
                        value={output.value}
                        disabled={definitionLocked}
                      />
                      <span className="font-bold">{output.title}</span>
                      {output.tag && (
                        <span className="text-muted-foreground text-xs">
                          {output.tag}
                        </span>
                      )}
                    </span>
                    <span className="text-muted-foreground text-xs">
                      {output.description}
                    </span>
                  </label>
                ))}
              </div>
            </RadioGroup>

            {draft.withLabels && (
              <>
                <p className="bg-muted/40 text-muted-foreground rounded-md border px-3 py-2.5 text-xs">
                  Labels cost flexibility: a trace that fits none of them is
                  still assigned one, so add a fallback label. Changed labels
                  apply to new traces; earlier traces keep their old label until
                  they are summarized again.
                </p>
                <TopicFacetLabelTable
                  draft={draft}
                  onOptionsChange={(options) => set({ options })}
                  definitionLocked={definitionLocked}
                  configLocked={configLocked}
                  error={labelError}
                />
                <section className="flex flex-col gap-1.5">
                  <h3 className="text-sm font-bold">Guidance</h3>
                  <Textarea
                    aria-label="Guidance"
                    placeholder="How to choose between the labels (optional)"
                    value={draft.labelsDescription}
                    disabled={definitionLocked}
                    onChange={(event) =>
                      set({ labelsDescription: event.target.value })
                    }
                  />
                  <p className="text-muted-foreground text-xs">
                    Passed to the model together with each label&apos;s
                    description.
                  </p>
                </section>
                <section className="flex flex-col gap-1.5">
                  <h3 className="text-sm font-bold">Clustering</h3>
                  <Tabs
                    value={draft.mode}
                    onValueChange={(value) =>
                      set({ mode: value === "global" ? "global" : "per_label" })
                    }
                  >
                    <Tabs.List
                      variant="inset"
                      size="sm"
                      aria-label="Clustering"
                    >
                      <Tabs.Trigger
                        value="global"
                        label="Across all labels"
                        disabled={configLocked}
                      />
                      <Tabs.Trigger
                        value="per_label"
                        label="Per label"
                        disabled={configLocked}
                      />
                    </Tabs.List>
                  </Tabs>
                  <p className="text-muted-foreground text-xs">
                    {draft.mode === "per_label"
                      ? `Clusters each label's summaries separately, so ${labelNames.slice(0, 2).join(" and ") || "the labels"} each get their own topics.`
                      : "Clusters all summaries together, so one topic can span several labels."}
                  </p>
                </section>
              </>
            )}
          </div>
        </Stepper>

        <Stepper number={3} size="md" title="Name facet" isCollapsible={false}>
          <div className="grid grid-cols-1 gap-3 pt-2 sm:grid-cols-2">
            <div className="flex flex-col gap-1">
              <Input
                aria-label="Facet name"
                placeholder="Facet name"
                value={draft.name}
                maxLength={100}
                disabled={!isNew || definitionLocked}
                error={nameError !== null}
                onChange={(event) => set({ name: event.target.value })}
              />
              {nameError && (
                <p className="text-destructive text-xs">{nameError}</p>
              )}
            </div>
            <Input
              aria-label="Facet description"
              placeholder="Short description (optional)"
              value={draft.description}
              maxLength={500}
              disabled={!isNew || definitionLocked}
              onChange={(event) => set({ description: event.target.value })}
            />
          </div>
        </Stepper>
      </div>
    </div>
  );
}
