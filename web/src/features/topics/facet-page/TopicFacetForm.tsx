import { useState } from "react";
import { Plus, X } from "@langfuse/icons";
import { Button } from "@/src/components/design-system/Button/Button";
import { Checkbox } from "@/src/components/design-system/Checkbox/Checkbox";
import { ExpandToggle } from "@/src/components/design-system/ExpandToggle/ExpandToggle";
import { IconButton } from "@/src/components/design-system/IconButton/IconButton";
import { Input } from "@/src/components/design-system/fields/Input/Input";
import { SelectInput } from "@/src/components/design-system/fields/SelectInput/SelectInput";
import { Stepper } from "@/src/components/design-system/Stepper/Stepper";
import { Tabs } from "@/src/components/design-system/Tabs/Tabs";
import { CodeMirrorEditor } from "@/src/components/editor/CodeMirrorEditor";
import {
  duplicateLabelValues,
  MAX_LABEL_OPTIONS,
  newLabelOption,
  type FacetDraft,
  type LabelOptionDraft,
} from "./topic-facet-draft";

type TopicFacetFormProps = {
  draft: FacetDraft;
  onChange: (draft: FacetDraft) => void;
  /** Built-in facets only change their settings; viewers change nothing. */
  editable: "all" | "settings" | "none";
  /** A new version keeps the facet's name and description. */
  lockName?: boolean;
};

const MATCH_OPTIONS = [
  { value: "one", label: "One label per trace" },
  {
    value: "several",
    label: "Several labels per trace",
    disabled: true as const,
    disabledReason: "Not supported yet",
  },
];

const RETURN_OPTIONS = [
  { value: "summary", label: "a summary" },
  { value: "label", label: "a summary and a label" },
] as const;

/** A facet's instructions, output and name, as numbered steps. */
export function TopicFacetForm({
  draft,
  onChange,
  editable,
  lockName = false,
}: TopicFacetFormProps) {
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const set = (patch: Partial<FacetDraft>) => onChange({ ...draft, ...patch });
  const setOption = (id: number, patch: Partial<LabelOptionDraft>) =>
    set({
      options: draft.options.map((option) =>
        option.id === id ? { ...option, ...patch } : option,
      ),
    });
  const definitionLocked = editable !== "all";
  const duplicates = duplicateLabelValues(draft);
  const filled = draft.options.filter((option) => option.value.trim());

  return (
    <div className="ph-no-capture flex flex-col">
      <Stepper number={1} size="md" title="Instructions" isCollapsible={false}>
        <div className="flex flex-col gap-2 pt-2">
          <p className="text-muted-foreground text-sm">
            What to summarize for each trace. Topics groups these summaries, so
            describe a pattern, not the specific user.
          </p>
          <CodeMirrorEditor
            mode="text"
            value={draft.prompt}
            editable={!definitionLocked}
            lineNumbers={false}
            minHeight={240}
            maxHeight={480}
            placeholder="Describe whether and why the user needed a human, focusing on the root cause."
            onChange={(prompt) => set({ prompt })}
          />
        </div>
      </Stepper>

      <Stepper number={2} size="md" title="Output" isCollapsible={false}>
        <div className="flex flex-col gap-3 pt-2">
          <div className="flex items-center gap-2 text-sm">
            <span className="text-muted-foreground w-16 shrink-0 font-bold">
              Return
            </span>
            <div className="w-64">
              <SelectInput
                aria-label="Output"
                placeholder="Output"
                value={draft.withLabels ? "label" : "summary"}
                options={[...RETURN_OPTIONS]}
                disabled={definitionLocked}
                onValueChange={(value) =>
                  set({ withLabels: value === "label" })
                }
              />
            </div>
          </div>
          {draft.withLabels && (
            <div className="flex flex-col gap-2 pl-[4.5rem]">
              <div className="w-64">
                <SelectInput
                  aria-label="Labels per trace"
                  placeholder="Labels per trace"
                  value="one"
                  options={MATCH_OPTIONS}
                  disabled={definitionLocked}
                  onValueChange={() => undefined}
                />
              </div>
              <Input
                aria-label="Label guidance"
                placeholder="How to choose a label (optional)"
                value={draft.labelsDescription}
                maxLength={500}
                disabled={definitionLocked}
                onChange={(event) =>
                  set({ labelsDescription: event.target.value })
                }
              />
              {draft.options.map((option, index) => (
                <div key={option.id} className="flex items-start gap-2">
                  <div className="w-32 shrink-0">
                    <Input
                      aria-label={`Label ${index + 1}`}
                      placeholder={`Label ${index + 1}`}
                      value={option.value}
                      maxLength={64}
                      disabled={definitionLocked}
                      error={duplicates.has(option.value.trim().toLowerCase())}
                      onChange={(event) =>
                        setOption(option.id, { value: event.target.value })
                      }
                    />
                  </div>
                  <div className="min-w-0 flex-1">
                    <Input
                      aria-label={`When label ${index + 1} applies`}
                      placeholder="When it applies (optional)"
                      value={option.description}
                      maxLength={500}
                      disabled={definitionLocked}
                      onChange={(event) =>
                        setOption(option.id, {
                          description: event.target.value,
                        })
                      }
                    />
                  </div>
                  {!definitionLocked && (
                    <IconButton
                      icon={X}
                      label={`Remove label ${index + 1}`}
                      size="sm"
                      variant="ghost"
                      disabled={draft.options.length <= 2}
                      onClick={() =>
                        set({
                          options: draft.options.filter(
                            (item) => item.id !== option.id,
                          ),
                        })
                      }
                    />
                  )}
                </div>
              ))}
              {duplicates.size > 0 && (
                <p className="text-destructive text-xs">
                  Labels must be unique.
                </p>
              )}
              {!definitionLocked &&
                draft.options.length < MAX_LABEL_OPTIONS && (
                  <div>
                    <Button
                      text="Add label"
                      icon={Plus}
                      variant="ghost"
                      size="sm"
                      onClick={() =>
                        set({
                          options: [
                            ...draft.options,
                            newLabelOption(
                              Math.max(0, ...draft.options.map((o) => o.id)) +
                                1,
                            ),
                          ],
                        })
                      }
                    />
                  </div>
                )}
              <ExpandToggle
                expanded={advancedOpen}
                onExpandedChange={setAdvancedOpen}
                label="Advanced"
                expandedLabel="Advanced"
                variant="icon"
                iconPosition="right"
                size="sm"
              />
              {advancedOpen && (
                <div className="flex flex-col gap-3 rounded-md border p-3 text-sm">
                  <div className="flex items-center gap-3">
                    <span className="text-muted-foreground">Find topics</span>
                    <Tabs
                      value={draft.mode}
                      onValueChange={(value) =>
                        set({
                          mode: value === "global" ? "global" : "per_label",
                        })
                      }
                    >
                      <Tabs.List
                        variant="inset"
                        size="sm"
                        aria-label="Find topics"
                      >
                        <Tabs.Trigger
                          value="per_label"
                          label="Within each label"
                          disabled={editable === "none"}
                        />
                        <Tabs.Trigger
                          value="global"
                          label="Across all traces"
                          disabled={editable === "none"}
                        />
                      </Tabs.List>
                    </Tabs>
                  </div>
                  {filled.length > 0 && (
                    <div className="grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-x-6 gap-y-2">
                      <span />
                      <span className="text-muted-foreground text-xs">
                        Hidden by default
                      </span>
                      <span className="text-muted-foreground text-xs">
                        Leave off the map
                      </span>
                      {filled.map((option) => (
                        <LabelSettingsRow
                          key={option.id}
                          option={option}
                          disabled={editable === "none"}
                          onChange={(patch) => setOption(option.id, patch)}
                        />
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </Stepper>

      <Stepper number={3} size="md" title="Name facet" isCollapsible={false}>
        <div className="grid grid-cols-1 gap-3 pt-2 sm:grid-cols-2">
          <Input
            aria-label="Facet name"
            placeholder="Facet name"
            value={draft.name}
            maxLength={100}
            disabled={definitionLocked || lockName}
            onChange={(event) => set({ name: event.target.value })}
          />
          <Input
            aria-label="Facet description"
            placeholder="Short description (optional)"
            value={draft.description}
            maxLength={500}
            disabled={definitionLocked || lockName}
            onChange={(event) => set({ description: event.target.value })}
          />
        </div>
      </Stepper>
    </div>
  );
}

function LabelSettingsRow({
  option,
  disabled,
  onChange,
}: {
  option: LabelOptionDraft;
  disabled: boolean;
  onChange: (patch: Partial<LabelOptionDraft>) => void;
}) {
  const value = option.value.trim();
  return (
    <>
      <span className="truncate" title={value}>
        {value}
      </span>
      <span className="flex justify-center">
        <Checkbox
          aria-label={`Hide ${value} by default`}
          checked={option.hidden}
          disabled={disabled}
          onCheckedChange={(checked) => onChange({ hidden: checked === true })}
        />
      </span>
      <span className="flex justify-center">
        <Checkbox
          aria-label={`Leave ${value} off the map`}
          checked={option.excluded}
          disabled={disabled}
          onCheckedChange={(checked) =>
            onChange({ excluded: checked === true })
          }
        />
      </span>
    </>
  );
}
