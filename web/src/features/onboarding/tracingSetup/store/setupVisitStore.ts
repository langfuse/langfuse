import { create } from "zustand";

import { INITIAL_TRACING_SETUP } from "../constants/initialTracingSetup";
import { tracingSetupReducer } from "../fns/tracingSetupReducer";
import type { ApiKeys, TracingSetupAction, TracingSetupState } from "../types";

type ProjectVisit = {
  /** The setup was on screen in this visit, so a first trace now earns "First trace received". */
  isSetupShown: boolean;
  /** "Setup viewed" went out for this project in this visit; a pick before the check answers sends it without marking the setup shown. */
  isViewReported: boolean;
  /** When a tracing page first saw this project's first-trace check without an answer, so every tracing page waits from the same moment; null once it answers. */
  checkStartedAt: number | null;
  /** Where the setup is: leaving the page and coming back shows it as it was. */
  setup: TracingSetupState;
  /** The keys made in this visit, secret included; Langfuse shows a secret only once, so leaving the page keeps them. */
  keys: ApiKeys | null;
  /** "First trace seen" went out for this project in this visit. */
  isFirstTraceReported: boolean;
  /** The next-step button was clicked or closed, so the table no longer offers it. */
  isNextStepDismissed: boolean;
};

type SetupVisitState = {
  visits: Record<string, ProjectVisit>;
  actions: {
    markSetupShown: (projectId: string) => void;
    markViewReported: (projectId: string) => void;
    /** Keeps the first start: a second page on the same running check waits from it. */
    startCheck: (projectId: string, at: number) => void;
    endCheck: (projectId: string) => void;
    dispatch: (projectId: string, action: TracingSetupAction) => void;
    saveKeys: (projectId: string, keys: ApiKeys) => void;
    markFirstTraceReported: (projectId: string) => void;
    dismissNextStep: (projectId: string) => void;
  };
};

const EMPTY_VISIT: ProjectVisit = {
  isSetupShown: false,
  isViewReported: false,
  checkStartedAt: null,
  setup: INITIAL_TRACING_SETUP,
  keys: null,
  isFirstTraceReported: false,
  isNextStepDismissed: false,
};

/** What the setup remembers for each project until a reload: in memory only, never written to storage. */
export const useSetupVisitStore = create<SetupVisitState>()((set) => {
  const update = (
    projectId: string,
    change: (visit: ProjectVisit) => Partial<ProjectVisit>,
  ) =>
    set((state) => {
      const visit = state.visits[projectId] ?? EMPTY_VISIT;
      return {
        visits: {
          ...state.visits,
          [projectId]: { ...visit, ...change(visit) },
        },
      };
    });
  return {
    visits: {},
    actions: {
      markSetupShown: (projectId) =>
        update(projectId, () => ({ isSetupShown: true })),
      markViewReported: (projectId) =>
        update(projectId, () => ({ isViewReported: true })),
      startCheck: (projectId, at) =>
        update(projectId, (visit) => ({
          checkStartedAt: visit.checkStartedAt ?? at,
        })),
      endCheck: (projectId) =>
        update(projectId, () => ({ checkStartedAt: null })),
      dispatch: (projectId, action) =>
        update(projectId, (visit) => ({
          setup: tracingSetupReducer(visit.setup, action),
        })),
      saveKeys: (projectId, keys) => update(projectId, () => ({ keys })),
      markFirstTraceReported: (projectId) =>
        update(projectId, () => ({ isFirstTraceReported: true })),
      dismissNextStep: (projectId) =>
        update(projectId, () => ({ isNextStepDismissed: true })),
    },
  };
});

/** This project's visit, or an empty one. */
export const selectVisit = (projectId: string) => (state: SetupVisitState) =>
  state.visits[projectId] ?? EMPTY_VISIT;
