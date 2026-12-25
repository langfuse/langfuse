import { useId, type ReactNode } from "react";
import { Plus } from "@langfuse/icons";
import { TOPICS_MAX_FACETS_PER_MAP } from "@langfuse/shared/topics";
import { Badge } from "@/src/components/design-system/Badge/Badge";
import { Button } from "@/src/components/design-system/Button/Button";
import { Checkbox } from "@/src/components/design-system/Checkbox/Checkbox";
import { Input } from "@/src/components/design-system/fields/Input/Input";
import { Slider } from "@/src/components/ui/Slider";
import { Switch } from "@/src/components/design-system/Switch/Switch";
import { SectionHeader } from "@/src/features/evals/v2/components/Evaluators/Testing/components/SectionHeader/SectionHeader";

/** A labelled block of a Topics slice dialog, e.g. "Traces" or "Facets". */
function TopicDialogSection({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <section className="flex min-w-0 flex-col gap-2">
      <div className="flex flex-col gap-0.5">
        <h3 className="text-sm leading-none font-bold">{label}</h3>
      </div>
      {children}
    </section>
  );
}

type TopicFacetOption = {
  id: string;
  name: string;
  description: string;
};

/** The facets a map answers, one row each with its description. */
function TopicFacetChecklist({
  facets,
  selectedIds,
  savedIds,
  onChange,
  onCreateFacet,
  disabled,
}: {
  facets: TopicFacetOption[];
  selectedIds: string[];
  savedIds?: string[];
  onChange: (ids: string[]) => void;
  /** Opens the facet editor. */
  onCreateFacet?: () => void;
  disabled?: boolean;
}) {
  const selected = new Set(selectedIds);
  const full = selected.size >= TOPICS_MAX_FACETS_PER_MAP;
  const saved = new Set(savedIds);
  // Restoring a removed facet above the cap is valid only for a subset of the saved map.
  const allowedAtCapacity = selectedIds.every((id) => saved.has(id))
    ? saved
    : selected;
  return (
    <section className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-bold">
          Facets{" "}
          <span className="text-muted-foreground font-normal">
            · {selected.size}/{TOPICS_MAX_FACETS_PER_MAP} selected
          </span>
        </h3>
        {onCreateFacet && (
          <Button
            text="New facet"
            icon={Plus}
            variant="ghost"
            size="sm"
            disabled={disabled}
            onClick={onCreateFacet}
          />
        )}
      </div>
      <div className="divide-y rounded-md border">
        {facets.map((facet) => (
          <div
            key={facet.id}
            className="grid grid-cols-[16px_minmax(0,1fr)] items-center gap-x-2.5 gap-y-1 px-3 py-2.5 sm:grid-cols-[16px_96px_minmax(0,1fr)]"
          >
            <Checkbox
              checked={selected.has(facet.id)}
              disabled={disabled || (full && !allowedAtCapacity.has(facet.id))}
              aria-label={facet.name}
              onCheckedChange={(next) =>
                onChange(
                  next === true
                    ? [...selectedIds, facet.id]
                    : selectedIds.filter((id) => id !== facet.id),
                )
              }
            />
            <span className="text-sm font-bold">{facet.name}</span>
            <span className="text-muted-foreground col-start-2 text-sm sm:col-start-auto">
              {facet.description}
            </span>
          </div>
        ))}
      </div>
    </section>
  );
}

function dailyEstimate(dailyTraces: number, samplePercent: number) {
  const perDay = (dailyTraces * samplePercent) / 100;
  if (perDay > 0 && perDay < 1) return "<1";
  return Math.round(perDay).toLocaleString("en-US");
}

function samplePercentFromInput(value: string, max: number) {
  if (!/^\d+$/.test(value)) return null;
  const percent = Number(value);
  if (percent < 1 || percent > max) return null;
  return percent;
}

function dailyVolumeLabel(perDay: string) {
  if (perDay === "<1") return "<1 new trace a day at this rate.";
  return `~${perDay} new ${perDay === "1" ? "trace" : "traces"} a day at this rate.`;
}

/** One row: the share of matching traces a scan analyzes, with its daily volume. */
function TopicSamplingField({
  value,
  maxPercent = 100,
  onChange,
  dailyTraces,
  disabled,
  tooltip,
}: {
  value: number;
  maxPercent?: number;
  onChange: (percent: number) => void;
  /** Matching traces per day; null while unknown. */
  dailyTraces: number | null;
  disabled?: boolean;
  tooltip: string;
}) {
  const perDay =
    dailyTraces === null ? null : dailyEstimate(dailyTraces, value);
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
      <SectionHeader
        title="Sampling rate"
        meta={null}
        description={
          [
            perDay === null ? null : dailyVolumeLabel(perDay),
            maxPercent < 100 ? `Organization limit: ${maxPercent}%.` : null,
          ]
            .filter(Boolean)
            .join(" ") || null
        }
        tooltip={tooltip}
        trailing={null}
      />
      <div className="flex items-center gap-2">
        {maxPercent > 1 && (
          <div className="w-32">
            <Slider
              min={1}
              max={maxPercent}
              step={1}
              value={[value]}
              aria-label="Sampling rate"
              disabled={disabled}
              onValueChange={(next) => onChange(next[0] ?? value)}
            />
          </div>
        )}
        <div className="w-16">
          <Input
            type="number"
            min={1}
            max={maxPercent}
            inputMode="numeric"
            aria-label="Sampling rate percent"
            value={String(value)}
            disabled={disabled || maxPercent === 1}
            onChange={(event) => {
              const percent = samplePercentFromInput(
                event.target.value,
                maxPercent,
              );
              if (percent !== null) onChange(percent);
            }}
          />
        </div>
        <span className="text-muted-foreground text-sm">%</span>
      </div>
    </div>
  );
}

function liveUpdatesDescription(on: boolean, topicsOff: boolean) {
  if (topicsOff)
    return on
      ? "Topics is off for this project. This map resumes when you turn Topics back on in Settings."
      : "Topics is off for this project. Turn Topics on in Settings to change live updates.";
  return on
    ? "Analyzes new matching traces as they arrive and refits nightly."
    : "Paused. The map keeps its current topics; new traces aren’t analyzed.";
}

/** Whether a map takes new traces: on is LIVE, off pauses it; `children` (the sample rate) show while on. */
function TopicLiveUpdatesField({
  on,
  onChange,
  topicsOff = false,
  children,
}: {
  on: boolean;
  onChange: (on: boolean) => void;
  /** Project-wide Topics processing is off: every map shows paused and locked. */
  topicsOff?: boolean;
  children: ReactNode;
}) {
  const id = useId();
  const live = on && !topicsOff;
  const description = liveUpdatesDescription(on, topicsOff);
  return (
    <section className="flex flex-col gap-4">
      <div className="flex items-center justify-between gap-3">
        <div className="flex flex-col gap-1">
          <span className="flex items-center gap-2">
            <label htmlFor={id} className="text-sm leading-none font-bold">
              Live updates
            </label>
            {live ? (
              <Badge text="LIVE" size="sm" color="success" />
            ) : (
              <Badge text="PAUSED" size="sm" color="filled" />
            )}
          </span>
          <p className="text-muted-foreground text-sm">{description}</p>
        </div>
        <Switch
          id={id}
          checked={live}
          disabled={topicsOff}
          onCheckedChange={onChange}
        />
      </div>
      {/* The sample rate stays editable while Topics is off, so a map can resume at a new rate. */}
      {on ? children : null}
    </section>
  );
}

/** Fields shared by the rule and analysis dialogs. */
export const TopicSliceFields = Object.assign(TopicDialogSection, {
  Section: TopicDialogSection,
  Facets: TopicFacetChecklist,
  Sampling: TopicSamplingField,
  LiveUpdates: TopicLiveUpdatesField,
});
