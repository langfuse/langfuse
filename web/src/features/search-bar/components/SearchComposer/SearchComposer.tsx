import * as React from "react";
import { useShallow } from "zustand/react/shallow";
import {
  QueryInput,
  useQueryInputController,
  type PastedText,
  type QueryCompletionPlan,
} from "@/src/components/design-system/fields/QueryInput/QueryInput";
import {
  useSearchBarStore,
  useSearchBarStoreApi,
  useSearchBarCommit,
} from "../../store/SearchBarStoreProvider";
import { draftsSemanticallyEqual } from "../../store/searchBarStore";
import { validateQuery } from "../../lib/validate";
import {
  deriveQueryTokens,
  type FilterValueWarning,
} from "../../lib/fns/deriveQueryTokens";
import { EVENTS_FIELD_REGISTRY, type FieldRegistry } from "../../lib/fields";
import type { FilterNode, Span } from "../../lib/ast";
import { getRecentSearches } from "../../lib/recent-searches";
import {
  scoreTypeContextFromObserved,
  type ObservedOptions,
} from "../../lib/observed-options";
import {
  applyPick,
  planInputCompletions,
  type CompletionOption,
  type QueryPresetSection,
} from "../../lib/completions";
import {
  SCORE_LEVEL_COLORS,
  SCORE_LEVEL_DESCRIPTIONS,
  SCORE_LEVEL_LABELS,
} from "@/src/components/ScoreTag";
import { composerPlaceholder } from "../presentation";
import { FilterValuesPopover } from "./FilterValuesPopover";
import type { ManagedEnvironmentPolicyConfig } from "@/src/features/filters/lib/managedEnvironmentPolicy";
import { AiFeaturesOffHint } from "@/src/features/ai-features/components/AiFeaturesOffHint";
import { PopoverController } from "@/src/components/ui/popover";
import {
  applyTokenFacetAction,
  createTokenFacetState,
  type TokenFacetState,
} from "../../lib/fns/tokenFacet";

const ASK_AI = {
  label: "Ask AI",
  title: "Ask AI to build or refine filters",
} as const;

function askAiAction({
  onActivateAi,
  aiFeaturesOffOrganizationId,
}: {
  onActivateAi: (() => void) | undefined;
  aiFeaturesOffOrganizationId: string | undefined;
}) {
  if (onActivateAi) return { ...ASK_AI, onClick: onActivateAi };
  if (aiFeaturesOffOrganizationId === undefined) return undefined;
  return {
    ...ASK_AI,
    renderDisabled: (button: React.ReactNode) => (
      <AiFeaturesOffHint
        organizationId={aiFeaturesOffOrganizationId}
        entryPoint="search_ask_ai"
        requirement="AI filters require AI features to be enabled for this organization."
        label={ASK_AI.title}
      >
        {button}
      </AiFeaturesOffHint>
    ),
  };
}

type ValuePickerState = {
  state: TokenFacetState;
  tokenFrom: number | null;
  virtualRef: React.RefObject<{ getBoundingClientRect: () => DOMRect }>;
};

const completionIcons = {
  recent: "history",
  preset: "bookmark",
  operator: "syntax",
  pattern: "syntax",
  field: "search",
  value: "search",
} as const satisfies Record<CompletionOption["kind"], string>;

export function SearchComposer({
  inputId,
  projectId,
  observed,
  managedEnvironmentPolicy,
  erroredColumns,
  retryingColumns,
  onActivateAi,
  aiFeaturesOffOrganizationId,
  onRequestColumns,
  onRetryColumn,
  onQueryPresetPick,
  presetSections,
  fieldReason,
  valueWarnings,
  freeTextReason,
  locked,
  transformPaste,
  registry = EVENTS_FIELD_REGISTRY,
  size = "default",
  searchIcon,
}: {
  inputId?: string;
  projectId?: string;
  size?: React.ComponentProps<typeof QueryInput>["size"];
  searchIcon?: boolean;
  /** Filters the host applies itself, shown before the query. See `lockedQuery`. */
  locked?: React.ComponentProps<typeof QueryInput>["locked"];
  /** Rewrites pasted text before it enters the draft. */
  transformPaste?: (text: string) => string | Promise<PastedText>;
  observed: ObservedOptions | undefined;
  managedEnvironmentPolicy?: ManagedEnvironmentPolicyConfig;
  erroredColumns?: ReadonlySet<string>;
  retryingColumns?: ReadonlySet<string>;
  onActivateAi?: () => void;
  /** Set while only the organization's AI features setting keeps Ask AI off. */
  aiFeaturesOffOrganizationId?: string;
  onRequestColumns?: (columns: readonly string[]) => void;
  onRetryColumn?: (column: string) => void;
  presetSections?: QueryPresetSection[];
  onQueryPresetPick?: (presetId: string) => void;
  fieldReason?: (
    field: string,
    filter?: Pick<FilterNode, "op" | "quoted" | "values">,
  ) => string | null;
  freeTextReason?: string | null;
  valueWarnings?: readonly FilterValueWarning[];
  registry?: FieldRegistry;
}) {
  const store = useSearchBarStoreApi();
  const commit = useSearchBarCommit();
  const { draft, valid, diagnostics, invalidRevealDraft } = useSearchBarStore(
    useShallow((state) => ({
      draft: state.draft,
      valid: state.draftValid,
      diagnostics: state.draftDiagnostics,
      invalidRevealDraft: state.invalidRevealDraft,
    })),
  );
  const scoreTypes = React.useMemo(
    () => scoreTypeContextFromObserved(observed),
    [observed],
  );
  const showDiagnostics = !valid && invalidRevealDraft === draft;
  const tokens = deriveQueryTokens({
    draft,
    scoreTypes,
    registry,
    showDiagnostics,
    valueWarnings,
    fieldReason,
    freeTextReason,
  });

  const controller = useQueryInputController();
  const valuePickerId = React.useId();
  const [valuePicker, setValuePicker] = React.useState<ValuePickerState | null>(
    null,
  );
  const valuePickerFocusRef = React.useRef<{
    trigger: HTMLButtonElement;
    editor: HTMLElement | null;
    from: number | null;
  } | null>(null);
  const restoreValuePickerFocusRef = React.useRef(false);
  const { autocompleteOpen, selectionSnapshot } = controller;
  const { start, end } = selectionSnapshot;
  const plan = React.useMemo(() => {
    if (!autocompleteOpen || start !== end) return null;
    return planInputCompletions(
      {
        input: draft,
        caret: Math.min(end, draft.length),
        observed,
        erroredColumns,
        recents:
          projectId && draft.trim().length === 0
            ? getRecentSearches(projectId)
            : [],
        presetSections,
        currentQueryText: draft,
      },
      registry,
    );
  }, [
    autocompleteOpen,
    start,
    end,
    draft,
    observed,
    erroredColumns,
    projectId,
    presetSections,
    registry,
  ]);

  // Preserve opaque column names, including commas, across request deduplication.
  const requestColumnsKey = JSON.stringify(plan?.requestColumns ?? []);
  React.useEffect(() => {
    const columns = JSON.parse(requestColumnsKey) as string[];
    if (columns.length === 0) return;
    onRequestColumns?.(columns);
  }, [requestColumnsKey, onRequestColumns]);

  const completions = deriveQueryCompletions({
    plan,
    draft,
    store,
    commit,
    onQueryPresetPick,
  });

  function focusValuePicker(event: Event) {
    const target = document
      .getElementById(valuePickerId)
      ?.querySelector<HTMLElement>('input, [role="checkbox"]');
    if (target !== null && target !== undefined) {
      event.preventDefault();
      target.focus();
    }
  }

  function restoreValuePickerFocus(event: Event) {
    event.preventDefault();
    if (restoreValuePickerFocusRef.current) {
      const focus = valuePickerFocusRef.current;
      const currentToken = tokens.find(
        (token) => token.from === focus?.from && token.collection !== undefined,
      );
      let currentTrigger = focus?.trigger.isConnected ? focus.trigger : null;
      if (currentTrigger === null && currentToken !== undefined)
        currentTrigger =
          focus?.editor?.querySelector<HTMLButtonElement>(
            `[data-segment-id="${CSS.escape(currentToken.id)}"] [data-query-collection]`,
          ) ?? null;
      (currentTrigger ?? focus?.editor)?.focus();
      controller.setAutocompleteOpen(false);
    }
    restoreValuePickerFocusRef.current = false;
  }

  function applyValuePickerEdit(
    previousQuery: string,
    nextState: TokenFacetState,
  ) {
    if (
      !draftsSemanticallyEqual(
        store.getState().draft,
        previousQuery,
        scoreTypes,
        registry,
      )
    )
      return false;
    store.getState().actions.setDraft(nextState.query);
    if (commit("facet") === null) return false;
    if (valuePickerFocusRef.current !== null)
      valuePickerFocusRef.current.from =
        nextState.expression === null ? null : nextState.span.from;
    setValuePicker((current) =>
      current === null
        ? null
        : {
            ...current,
            state: nextState,
            tokenFrom:
              nextState.expression === null ? null : nextState.span.from,
          },
    );
    return true;
  }

  function openValuePicker(
    token: Span,
    anchor: HTMLButtonElement,
    openPopover: () => void,
    valueToToggle?: string,
  ) {
    const initialState = createTokenFacetState(
      store.getState().draft,
      token,
      registry,
    );
    if (initialState === null) return;
    const rect = anchor.getBoundingClientRect();
    const reference = anchor.closest<HTMLElement>('[role="search"]') ?? anchor;
    valuePickerFocusRef.current = {
      trigger: anchor,
      editor: reference.querySelector<HTMLElement>('[contenteditable="true"]'),
      from: token.from,
    };
    restoreValuePickerFocusRef.current = false;
    const nextState =
      valueToToggle === undefined
        ? initialState
        : applyTokenFacetAction(
            initialState,
            [],
            { kind: "toggle", value: valueToToggle },
            registry,
            managedEnvironmentPolicy,
          );
    const state =
      nextState === initialState ||
      (validateQuery(nextState.query, scoreTypes, registry).valid &&
        applyValuePickerEdit(initialState.query, nextState))
        ? nextState
        : initialState;
    const base = reference.getBoundingClientRect();
    const leftOffset = rect.left - base.left;
    const topOffset = rect.top - base.top;
    setValuePicker({
      state,
      tokenFrom: state.expression === null ? null : state.span.from,
      virtualRef: {
        current: {
          getBoundingClientRect: () => {
            if (anchor.isConnected) return anchor.getBoundingClientRect();
            const current = reference.getBoundingClientRect();
            return new DOMRect(
              current.left + leftOffset,
              current.top + topOffset,
              rect.width,
              rect.height,
            );
          },
        },
      },
    });
    const field = registry.resolveField(initialState.template.key);
    if (
      field?.type === "field" &&
      (field.field.syncMode === "exactOption" ||
        field.field.syncMode === "arrayOption")
    ) {
      onRequestColumns?.([field.field.id]);
    }
    controller.setAutocompleteOpen(false);
    openPopover();
  }

  return (
    <PopoverController
      contentId={valuePickerId}
      ariaLabel="Edit filter values"
      align="start"
      contentClassName="w-80 max-w-[calc(100vw-24px)] p-0 py-2"
      disabled={false}
      modal={false}
      onOpenAutoFocus={focusValuePicker}
      onEscapeKeyDown={() => {
        restoreValuePickerFocusRef.current = true;
      }}
      onCloseAutoFocus={restoreValuePickerFocus}
      onOpenChange={(isOpen) => {
        if (!isOpen) setValuePicker(null);
      }}
      renderContent={({ closePopover }) =>
        valuePicker !== null ? (
          <FilterValuesPopover
            state={valuePicker.state}
            registry={registry}
            scoreTypes={scoreTypes}
            observed={observed}
            managedEnvironmentPolicy={managedEnvironmentPolicy}
            canRequestValues={onRequestColumns !== undefined}
            erroredColumns={erroredColumns}
            retryingColumns={retryingColumns}
            onRetryColumn={onRetryColumn}
            onClose={() => {
              restoreValuePickerFocusRef.current = true;
              closePopover();
            }}
            onApply={applyValuePickerEdit}
          />
        ) : null
      }
    >
      {({ openPopover, Anchor, isOpen }) => (
        <>
          {valuePicker !== null ? (
            <Anchor virtualRef={valuePicker.virtualRef} />
          ) : null}
          <QueryInput
            inputId={inputId}
            label="Search"
            size={size}
            searchIcon={searchIcon}
            value={draft}
            diagnostics={showDiagnostics ? diagnostics : []}
            tokens={tokens}
            locked={locked}
            transformPaste={transformPaste}
            placeholder={composerPlaceholder(registry)}
            action={askAiAction({ onActivateAi, aiFeaturesOffOrganizationId })}
            onValueChange={(value) => store.getState().actions.setDraft(value)}
            onCommit={(value, reason) => {
              const state = store.getState();
              if (value !== state.draft) state.actions.setDraft(value);
              return commit(reason);
            }}
            onRemoveToken={(token) => {
              const { actions, draft } = store.getState();
              const replacement = token.warning?.replacement;
              if (replacement != null) {
                actions.setDraft(
                  draft.slice(0, token.from) +
                    replacement +
                    draft.slice(token.to),
                );
              } else {
                actions.removeChipSpan(token.from, token.to);
              }
              if (store.getState().draftValid) commit("pick");
            }}
            areEquivalent={(left, right) =>
              draftsSemanticallyEqual(left, right, scoreTypes, registry)
            }
            controller={controller}
            completions={completions}
            tokenEditor={
              isOpen && valuePicker !== null && valuePicker.tokenFrom !== null
                ? {
                    from: valuePicker.tokenFrom,
                    popupId: valuePickerId,
                  }
                : undefined
            }
            onEditToken={(token, anchor, valueToToggle) =>
              openValuePicker(token, anchor, openPopover, valueToToggle)
            }
          />
        </>
      )}
    </PopoverController>
  );
}

function deriveQueryCompletions({
  plan,
  draft,
  store,
  commit,
  onQueryPresetPick,
}: {
  plan: ReturnType<typeof planInputCompletions> | null;
  draft: string;
  store: ReturnType<typeof useSearchBarStoreApi>;
  commit: ReturnType<typeof useSearchBarCommit>;
  onQueryPresetPick?: (presetId: string) => void;
}): QueryCompletionPlan | null {
  if (plan === null) return null;
  const options = plan.sections.flatMap((section) =>
    section.options.map((option) => {
      const completeQuery =
        option.kind === "recent" || option.kind === "preset";
      const edit = (() => {
        if (option.kind === "recent" || option.kind === "preset") {
          const next = option.query.length > 0 ? `${option.query} ` : "";
          return { next, caret: next.length, keepOpen: false };
        }
        return applyPick(option, draft, plan);
      })();
      return {
        id: option.id,
        label: option.label,
        detail: option.kind === "recent" ? undefined : option.detail,
        section: section.title,
        icon: completionIcons[option.kind],
        selected: option.kind === "value" && option.active,
        badges:
          option.kind === "field"
            ? option.scoreLevels?.map((level) => ({
                text: SCORE_LEVEL_LABELS[level],
                color: SCORE_LEVEL_COLORS[level],
                description: SCORE_LEVEL_DESCRIPTIONS[level],
              }))
            : undefined,
        labelColor:
          option.kind === "pattern"
            ? (
                [
                  "pink",
                  "teal",
                  "amber",
                  "orange",
                  "emerald",
                  "yellow",
                  "green",
                  "blue",
                  "purple",
                  "violet",
                ] as const
              ).find((color) =>
                option.textClassName?.includes(`text-${color}-`),
              )
            : undefined,
        edit,
        onApplied: () => {
          const state = store.getState();
          if (completeQuery) {
            if (!state.draftValid) {
              state.actions.revealInvalid();
              return;
            }
            const committed = commit(
              "pick",
              option.kind === "preset" ? { replaceHidden: true } : undefined,
            );
            if (option.kind === "preset" && committed !== null)
              onQueryPresetPick?.(option.id);
            return;
          }
          if (option.kind === "field" && option.fieldId.endsWith(".")) return;
          if (state.draftValid) commit("pick");
        },
      };
    }),
  );
  return {
    options,
    autoHighlight: plan.autoHighlight === true,
    loading: plan.loading,
  };
}
