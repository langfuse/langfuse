// Search-bar row: the query composer at full width, with an AI sub-mode.
// EventsTable owns the sticky stack around this row + the toolbar so the toolbar
// cannot scroll under the composer. Time-range + refresh controls live in the
// toolbar row below (next to the filter toggle and views), not here. Left
// padding matches the toolbar row below so the bar's left edge aligns with it.
//
// AI mode (the "Ask AI" affordance) swaps the grammar composer for a
// natural-language prompt. The generated filters are applied
// through `setFilterState` — the SAME path the facet sidebar uses — so the
// composer re-derives them as editable pills when we switch back. When opened
// with filters present, the bar's live draft is the refine context, so the
// model updates the existing filters instead of starting from scratch — read
// live from the store (not snapshotted), since the sidebar can change the
// filters while AI mode is open.

import * as React from "react";
import { useStore } from "zustand";
import { TriangleAlert, X } from "@langfuse/icons";

import { type FilterState } from "@langfuse/shared";
import { Badge } from "@/src/components/design-system/Badge/Badge";
import { CustomTooltip } from "@/src/components/design-system/CustomTooltip/CustomTooltip";
import { useQueryProject } from "@/src/features/projects/hooks";
import { cn } from "@/src/utils/tailwind";
import {
  scoreTypeContextFromObserved,
  type ObservedOptions,
  type ObservedScoreNames,
} from "@/src/features/search-bar/lib/observed-options";
import { aiContextObservedOptionsKeys } from "@/src/features/search-bar/lib/ai-context";
import { removeUnknownKeyedOptions } from "@/src/features/search-bar/lib/edits";
import {
  EVENTS_FIELD_REGISTRY,
  type FieldRegistry,
} from "@/src/features/search-bar/lib/fields";
import { ComposerWithPreview } from "@/src/features/search-bar/components/ComposerWithPreview";
import { type QueryInput } from "@/src/components/design-system/fields/QueryInput/QueryInput";
import { SearchBarAiPrompt } from "@/src/features/search-bar/components/SearchBarAiPrompt";
import { HiddenFiltersHint } from "@/src/features/search-bar/components/HiddenFiltersHint";
import {
  SearchBarStoreProvider,
  useSearchBarCommit,
  useSearchBarStore,
  useSearchBarStoreApi,
} from "@/src/features/search-bar/store/SearchBarStoreProvider";
import type {
  SearchBarStore,
  SearchBarStoreState,
} from "@/src/features/search-bar/store/searchBarStore";
import type { SearchCommit } from "@/src/features/search-bar/hooks/useEventsSearchBar";
import type { QueryPresetSection } from "@/src/features/search-bar/lib/completions";
import type { ManagedEnvironmentPolicyConfig } from "@/src/features/filters/lib/managedEnvironmentPolicy";
import type { FilterNode } from "@/src/features/search-bar/lib/ast";

type EventsSearchBarRowProps = Omit<
  React.ComponentProps<typeof EventsSearchBarRowContent>,
  "aiFeaturesEnabled"
>;

export function EventsSearchBarRow(props: EventsSearchBarRowProps) {
  const registry = props.registry ?? EVENTS_FIELD_REGISTRY;
  return props.projectId && registry.aiFilterPrompt ? (
    <ProjectSearchBarRow {...props} />
  ) : (
    <EventsSearchBarRowContent {...props} aiFeaturesEnabled={false} />
  );
}

function ProjectSearchBarRow(props: EventsSearchBarRowProps) {
  const { organization } = useQueryProject();
  return (
    <EventsSearchBarRowContent
      {...props}
      aiFeaturesEnabled={Boolean(organization?.aiFeaturesEnabled)}
    />
  );
}

function EventsSearchBarRowContent({
  inputId,
  aiFeaturesEnabled,
  projectId,
  tableName,
  isV4 = true,
  store,
  commit,
  hiddenFilters,
  observed,
  managedEnvironmentPolicy,
  erroredColumns,
  fieldReason,
  freeTextReason,
  onApplyFilters,
  onRequestColumns,
  presetSections,
  onQueryPresetPick,
  aiDataContext,
  aiScoreNames,
  registry = EVENTS_FIELD_REGISTRY,
  size = "default",
  spacing = "table",
}: {
  aiFeaturesEnabled: boolean;
  inputId?: string;
  spacing?: "table" | "page" | "flush";
  projectId?: string;
  /** Table this bar filters — threaded to AI-prompt analytics (LFE-10781). */
  tableName: string;
  isV4?: boolean;
  store: SearchBarStore;
  commit: SearchCommit;
  /** Applied filters the bar cannot show (`useEventsSearchBar().hiddenFilters`). */
  hiddenFilters: FilterState;
  observed: ObservedOptions | undefined;
  managedEnvironmentPolicy?: ManagedEnvironmentPolicyConfig;
  /** Columns whose lazy fetch terminally errored — value-stage loading settles to
   *  empty (per column) instead of pinning, matching the sidebar's settled-error
   *  state, without blocking other columns. */
  erroredColumns?: ReadonlySet<string>;
  /** Given a filter token's field, the reason it is not applied on the current
   *  surface (e.g. the chart view can't filter on it) — dims the pill + hover.
   *  Undefined leaves all filters active. */
  fieldReason?: (
    field: string,
    filter?: Pick<FilterNode, "op" | "quoted" | "values">,
  ) => string | null;
  /** Reason free-text tokens are not applied on the current surface, or null. */
  freeTextReason?: string | null;
  /**
   * Applies AI-generated filters (apply-immediately); the bar re-derives them.
   * Preserves filters the grammar can't represent (no-silent-drop contract) —
   * comes from `useEventsSearchBar.applyFilters`, not a raw `setFilterState`.
   */
  onApplyFilters: (filters: FilterState) => void;
  /**
   * Lazy filter-options: widen the requested column set on demand. Threaded to
   * the composer (request a field's values when typed) and fired on Ask AI open
   * (request the observed-options keys so the prompt sees real values).
   */
  onRequestColumns?: (columns: readonly string[]) => void;
  /** Complete queries supplied by the host view. */
  presetSections?: QueryPresetSection[];
  onQueryPresetPick?: (presetId: string) => void;
  /** Project data context (observed values + metadata keys + result count) for
   *  the AI prompt — built by EventsTable from filterOptions + visible rows. */
  aiDataContext?: string;
  /** Observed score names by column type, for the server's score-name
   *  validation of the generated filters (undefined sets are not enforced). */
  aiScoreNames?: ObservedScoreNames;
  /** The view-specific grammar and filter contract. */
  registry?: FieldRegistry;
  /** `large` on full-page lists; embedded toolbars keep the default. */
  size?: React.ComponentProps<typeof QueryInput>["size"];
}) {
  const [aiOpen, setAiOpen] = React.useState(false);
  // Mirror the legacy wand gate: org-level AI features. The server
  // enforces it too, so this only governs whether the affordance is offered.
  // Org entitlement AND a prompt written for this view — see
  // FieldRegistry.aiFilterPrompt. Without the second half a new surface silently
  // inherits the events prompt.
  const aiRegistryId =
    registry.id === "events" ||
    registry.id === "evaluationRules" ||
    registry.id === "evaluatorSamples" ||
    registry.id === "ruleSamples" ||
    registry.id === "sessions" ||
    registry.id === "scores" ||
    registry.id === "experiments" ||
    registry.id === "users"
      ? registry.id
      : undefined;
  const aiAvailable =
    Boolean(projectId && aiRegistryId && aiFeaturesEnabled) &&
    registry.aiFilterPrompt;

  const activateAi = React.useCallback(() => {
    // Ground the model on real project values: lazily request the AI columns so
    // they are loaded by the time the user submits a prompt.
    onRequestColumns?.(aiContextObservedOptionsKeys(registry));
    setAiOpen(true);
  }, [onRequestColumns, registry]);

  const hasStaleKeyedOptions = useStore(store, hasStaleKeyedOptionDiagnostics);

  return (
    <div
      className={cn(
        "min-w-0",
        spacing === "table" && "px-2 pt-2 pb-1",
        spacing === "page" && "px-3 pt-2 pb-1",
        spacing === "flush" && "p-0",
      )}
    >
      {aiOpen && aiAvailable && aiRegistryId && projectId ? (
        <SearchBarAiPrompt
          key={`${projectId}:${tableName}:${registry.id}`}
          projectId={projectId}
          tableName={tableName}
          isV4={isV4}
          store={store}
          dataContext={aiDataContext}
          scoreNames={aiScoreNames}
          registryId={aiRegistryId}
          registry={registry}
          size={size}
          onApply={onApplyFilters}
          onExit={() => setAiOpen(false)}
        />
      ) : (
        <SearchBarStoreProvider store={store} commit={commit}>
          <div className="flex min-w-0 items-start gap-2">
            <div className="min-w-0 flex-1">
              <ComposerWithPreview
                inputId={inputId}
                projectId={projectId}
                observed={observed}
                managedEnvironmentPolicy={managedEnvironmentPolicy}
                erroredColumns={erroredColumns}
                fieldReason={fieldReason}
                freeTextReason={freeTextReason}
                onActivateAi={aiAvailable ? activateAi : undefined}
                onRequestColumns={onRequestColumns}
                presetSections={presetSections}
                onQueryPresetPick={onQueryPresetPick}
                registry={registry}
                size={size}
              />
            </div>
            {hasStaleKeyedOptions && (
              <StaleKeyedOptionsAction
                observed={observed}
                registry={registry}
                size={size}
              />
            )}
            {hiddenFilters.length > 0 && (
              // Centred on the bar's first line, whose height follows `size`.
              <div
                className={cn(
                  "flex shrink-0 items-center",
                  size === "large" ? "h-9" : "h-8",
                )}
              >
                <HiddenFiltersHint filters={hiddenFilters} />
              </div>
            )}
          </div>
        </SearchBarStoreProvider>
      )}
    </div>
  );
}

function isStaleKeyedOptionDiagnostic(
  diagnostic: SearchBarStoreState["draftDiagnostics"][number],
): boolean {
  return (
    diagnostic.severity === "warning" &&
    diagnostic.code === "unknown-keyed-option"
  );
}

function hasStaleKeyedOptionDiagnostics(state: SearchBarStoreState): boolean {
  return (
    state.warningsRevealed &&
    state.draftValid &&
    state.draftDiagnostics.some(isStaleKeyedOptionDiagnostic)
  );
}

function StaleKeyedOptionsAction({
  observed,
  registry,
  size,
}: {
  observed: ObservedOptions | undefined;
  registry: FieldRegistry;
  size: React.ComponentProps<typeof QueryInput>["size"];
}) {
  const store = useSearchBarStoreApi();
  const commit = useSearchBarCommit();
  const diagnostics = useSearchBarStore((state) => state.draftDiagnostics);
  const staleDiagnostics = diagnostics.filter(isStaleKeyedOptionDiagnostic);

  const label =
    staleDiagnostics.length <= 1
      ? "Remove stale filter"
      : `Remove ${staleDiagnostics.length} stale filters`;

  const handleRemove = () => {
    const { draft, draftValid } = store.getState();
    if (!draftValid) return;
    const next = removeUnknownKeyedOptions(
      draft,
      registry,
      scoreTypeContextFromObserved(observed),
    );
    if (next === draft) return;
    store.getState().actions.setDraft(next);
    if (store.getState().draftValid) commit("pick");
  };

  return (
    <div
      className={cn(
        "flex shrink-0 items-center",
        size === "large" ? "h-9" : "h-8",
      )}
    >
      <CustomTooltip
        content={
          <div className="ph-no-capture flex flex-col gap-1 text-xs">
            {staleDiagnostics.map((diagnostic) => (
              <p
                key={`${diagnostic.from}:${diagnostic.to}:${diagnostic.message}`}
              >
                {diagnostic.message}
              </p>
            ))}
            <p className="text-muted-foreground">
              Click to remove stale filter values.
            </p>
          </div>
        }
      >
        {({ getTriggerProps }) => (
          <Badge
            {...getTriggerProps()}
            data-testid="search-bar-remove-stale-filters"
            color="warning"
            size="md"
            leadingIcon={TriangleAlert}
            trailingIcon={X}
            text={label}
            onDismiss={handleRemove}
          />
        )}
      </CustomTooltip>
    </div>
  );
}
