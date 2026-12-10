import { createContext, useContext, type ReactNode } from "react";
import { useStore } from "zustand";
import type {
  RuleSetupStore,
  RuleSetupStoreState,
} from "@/src/features/evals/v2/types/rules";

const RuleSetupStoreContext = createContext<RuleSetupStore | null>(null);

export function RuleSetupStoreProvider({
  children,
  store,
}: {
  children: ReactNode;
  store: RuleSetupStore;
}) {
  return (
    <RuleSetupStoreContext.Provider value={store}>
      {children}
    </RuleSetupStoreContext.Provider>
  );
}

export function useRuleSetupStore<TValue>(
  selector: (state: RuleSetupStoreState) => TValue,
): TValue {
  const store = useContext(RuleSetupStoreContext);

  if (!store) {
    throw new Error(
      "useRuleSetupStore must be used within RuleSetupStoreProvider",
    );
  }

  return useStore(store, selector);
}
