import { createContext, useContext, type ReactNode } from "react";
import { useStore } from "zustand";
import {
  type EvaluatorSetupStore,
  type EvaluatorSetupStoreState,
} from "@/src/features/evals/v2/store/evaluatorSetupStore/evaluatorSetupStore";

const EvaluatorSetupStoreContext = createContext<EvaluatorSetupStore | null>(
  null,
);

export function EvaluatorSetupStoreProvider({
  children,
  store,
}: {
  children: ReactNode;
  store: EvaluatorSetupStore;
}) {
  return (
    <EvaluatorSetupStoreContext.Provider value={store}>
      {children}
    </EvaluatorSetupStoreContext.Provider>
  );
}

export function useEvaluatorSetupStore<TValue>(
  selector: (state: EvaluatorSetupStoreState) => TValue,
): TValue {
  const store = useContext(EvaluatorSetupStoreContext);

  if (!store) {
    throw new Error(
      "useEvaluatorSetupStore must be used within EvaluatorSetupStoreProvider",
    );
  }

  return useStore(store, selector);
}
