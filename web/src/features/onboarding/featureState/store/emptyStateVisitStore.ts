import { create } from "zustand";

type EmptyStateVisitState = {
  /** Keyed by project, feature and state: one "viewed" each per visit. */
  viewed: Record<string, true>;
  actions: { markViewed: (key: string) => void };
};

/** Which empty states were shown in this visit, until a reload: in memory only. */
export const useEmptyStateVisitStore = create<EmptyStateVisitState>()(
  (set) => ({
    viewed: {},
    actions: {
      markViewed: (key) =>
        set((state) => ({ viewed: { ...state.viewed, [key]: true } })),
    },
  }),
);
