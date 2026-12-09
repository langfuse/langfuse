// Per-mount search-bar store — DRAFT ONLY (plus an ephemeral preview overlay).
//
// Data direction is deliberately dumb and one-way: the table's URL filter
// state (FilterState + searchQuery/searchType) is the single source of truth.
// The committed query is DERIVED from it (filterStateToQueryText) and seeded
// into this store's draft via `resetTo`. The store therefore holds only the
// live editing buffer — there is no second "committed" copy to keep in sync,
// and nothing here ever writes back to the filter state (that happens in the
// container's commit workflow). This removes the reconciliation/loop-guard the
// old two-source design needed.
//
// `previewText` is a display-only overlay on top of that model (a hovered
// preset row shows the query it would apply). It is rendered instead of the
// draft while active but is not an edit buffer: it never merges into the
// draft, never commits, and any real draft write clears it — so previews are
// non-destructive by construction, not by careful restore logic.

import { createStore, type StoreApi } from "zustand/vanilla";

import type { ScoreTypeContext } from "../lib/adapter";
import { astEquals } from "../lib/ast";
import { removeToken } from "../lib/edits";
import { EVENTS_FIELD_REGISTRY, type FieldRegistry } from "../lib/fields";
import { foldDerivedNegation } from "../lib/filter-state-to-query";
import { parse, type Diagnostic } from "../lib/langQ";
import { scoreTypeContextEqual } from "../lib/observed-options";
import { validateQuery } from "../lib/validate";

/**
 * True when two query texts are SEMANTICALLY identical — same AST after folding
 * derived negation — so they differ only in rawKey/alias casing (`env`↔
 * `environment`), value format (`2.0`↔`2`, `TRUE`↔`true`), the exact operator
 * (`level:=ERROR`↔`level:ERROR`), folded negation (`-latency:>2`↔`latency:<=2`),
 * or trailing whitespace. The shared parity check used by BOTH `resetTo` (keep
 * the user's typed form on a commit echo) and the composer's commit-advance
 * (decide whether the typed draft can stand, or the canonical must be used so
 * the resetTo echo still no-ops and the caret stays put). Keeping it in one
 * place stops those two decisions from drifting.
 */
export function draftsSemanticallyEqual(
  a: string,
  b: string,
  scoreTypes?: ScoreTypeContext,
  registry: FieldRegistry = EVENTS_FIELD_REGISTRY,
): boolean {
  return astEquals(
    foldDerivedNegation(parse(a, registry).ast, scoreTypes, registry),
    foldDerivedNegation(parse(b, registry).ast, scoreTypes, registry),
  );
}

export type SearchBarStoreState = {
  /** Live editing buffer. */
  draft: string;
  /**
   * Ephemeral preview overlay (a preset row being hovered/focused shows the
   * query it would apply). Rendered INSTEAD of the draft while non-null; it
   * never merges into the draft, so ending a preview cannot lose in-progress
   * typing — the draft was simply never touched. Any real draft write clears
   * it (an edit always ends a preview).
   */
  previewText: string | null;
  /** Pure derivations of `draft`, cached on write to avoid re-parsing. */
  draftDiagnostics: Diagnostic[];
  draftValid: boolean;
  /**
   * The draft for which a commit was last attempted while invalid. The editor
   * shows global diagnostics only when this equals the current draft, so the
   * red state appears on Enter/blur — not while the user is mid-typing.
   */
  invalidRevealDraft: string | null;
  /**
   * True when the draft reflects a settled/committed query (initial load,
   * saved view, shared URL, sidebar edit, or explicit commit) rather than
   * in-progress typing. Gates non-blocking stale-option warnings so partial
   * values being typed never flash warning chrome or shift the layout.
   */
  warningsRevealed: boolean;

  actions: {
    setDraft: (next: string) => void;
    /**
     * Seed the draft from the derived committed baseline (commit echo, sidebar
     * edit, saved view, navigation). The ONE external→local sync; it never
     * writes anywhere else, so it cannot loop.
     */
    resetTo: (committedText: string) => void;
    /** Remove the token at `[from,to)` in the draft; returns the new text so
     * the caller can commit it. */
    removeChipSpan: (from: number, to: number) => string;
    /** Mark the current draft as a failed commit so diagnostics can show. */
    revealInvalid: () => void;
    /** Mark the current draft as settled/committed so non-blocking warnings can show. */
    revealWarnings: () => void;
    /**
     * Re-run validation on the current draft without changing the draft or the
     * reveal state. Called when async context (observed score types) loads
     * after the draft was typed, so `draftValid` doesn't stay stale.
     */
    revalidate: () => void;
    /** Show `text` in the bar as a non-destructive preview overlay. */
    setPreview: (text: string) => void;
    /** End the preview; the untouched draft shows again. Safe to call twice. */
    clearPreview: () => void;
  };
};

export type SearchBarStore = StoreApi<SearchBarStoreState>;

/**
 * The resolver thunks keep draft validation aligned with the same live score
 * context and field registry that planCommit uses. This matters for registries
 * whose allowed values arrive asynchronously.
 */
export function createSearchBarStore(
  resolveScoreTypes?: () => ScoreTypeContext | undefined,
  registryOrResolver:
    | FieldRegistry
    | (() => FieldRegistry) = EVENTS_FIELD_REGISTRY,
): SearchBarStore {
  const resolveRegistry =
    typeof registryOrResolver === "function"
      ? registryOrResolver
      : () => registryOrResolver;

  return createStore<SearchBarStoreState>((set, get) => {
    // The score-type context used by the most recent validation. revalidate()
    // bails when the context is set-equal to this, so observed-identity churn
    // (a relative range + auto-refresh rebuilds the context every tick) doesn't
    // re-parse the draft and emit a fresh diagnostics array for no change.
    let lastScoreTypes: ScoreTypeContext | undefined;
    let lastRegistry: FieldRegistry | undefined;
    let hasValidated = false;

    const writeDraft = (next: string, warningsRevealed = false) => {
      const scoreTypes = resolveScoreTypes?.();
      const registry = resolveRegistry();
      lastScoreTypes = scoreTypes;
      lastRegistry = registry;
      hasValidated = true;
      const res = validateQuery(next, scoreTypes, registry);
      set({
        draft: next,
        // A real edit always ends a preview — the overlay must never sit over
        // a draft that changed underneath it.
        previewText: null,
        draftDiagnostics: res.diagnostics,
        draftValid: res.valid,
        invalidRevealDraft: null,
        warningsRevealed,
      });
    };

    return {
      draft: "",
      previewText: null,
      draftDiagnostics: [],
      draftValid: true,
      invalidRevealDraft: null,
      warningsRevealed: true,

      actions: {
        setDraft: (next) =>
          writeDraft(
            next,
            next === get().draft ? get().warningsRevealed : false,
          ),
        resetTo: (committedText) => {
          const draft = get().draft;
          if (committedText === draft) return;
          // Keep the user's typed form when it is SEMANTICALLY identical to the
          // re-derived committed text. The commit echo bounces through canonical
          // URL filter state (no slot for a typed alias), so a string compare
          // would clobber `env:dev` with `environment:dev` on every commit —
          // violating "no silent rewrites". An AST compare (which ignores
          // rawKey/casing) lets an equivalent draft stand; a genuinely different
          // commit (sidebar edit, saved view, external nav) still re-seeds.
          // foldDerivedNegation additionally normalizes what the lowering
          // canonicalizes — value format (`latency:2.0`↔`latency:2`,
          // `isRoot:TRUE`↔`isRoot:true`), the exact op (`level:=ERROR`↔`level:ERROR`),
          // and the negations folded into the value/operator (`-latency:>2`↔
          // `latency:<=2`) — so those typed forms stand too. scoreTypes lets it
          // Number-normalize numeric (not categorical) score values. It preserves
          // structure/order, so free-text canonicalization is kept.
          const scoreTypes = resolveScoreTypes?.();
          const registry = resolveRegistry();
          if (
            draftsSemanticallyEqual(committedText, draft, scoreTypes, registry)
          )
            return;
          writeDraft(committedText, true);
        },
        removeChipSpan: (from, to) => {
          const registry = resolveRegistry();
          const next = removeToken(get().draft, { from, to }, registry);
          writeDraft(next, false);
          return next;
        },
        revealInvalid: () => set({ invalidRevealDraft: get().draft }),
        revealWarnings: () => {
          if (!get().warningsRevealed) set({ warningsRevealed: true });
        },
        setPreview: (text) => {
          if (get().previewText === text) return;
          set({ previewText: text });
        },
        clearPreview: () => {
          if (get().previewText === null) return;
          set({ previewText: null });
        },
        revalidate: () => {
          const scoreTypes = resolveScoreTypes?.();
          const registry = resolveRegistry();
          // Nothing to refresh: the draft was already validated against an
          // equal context and registry (writeDraft and revalidate both record
          // them), so the result would be identical. Skip the parse + set to
          // avoid a no-op re-render from the fresh diagnostics array.
          if (
            hasValidated &&
            registry === lastRegistry &&
            scoreTypeContextEqual(scoreTypes, lastScoreTypes)
          )
            return;
          lastScoreTypes = scoreTypes;
          lastRegistry = registry;
          hasValidated = true;
          const wasValid = get().draftValid;
          const res = validateQuery(get().draft, scoreTypes, registry);
          set({
            draftDiagnostics: res.diagnostics,
            draftValid: res.valid,
            // If newly-arrived score types unmask an already-committed draft as
            // invalid (committed earlier against an empty context while
            // filterOptions was loading), reveal the red state so the bad
            // commit stops being silent.
            ...(wasValid && !res.valid
              ? { invalidRevealDraft: get().draft }
              : {}),
          });
        },
      },
    };
  });
}
