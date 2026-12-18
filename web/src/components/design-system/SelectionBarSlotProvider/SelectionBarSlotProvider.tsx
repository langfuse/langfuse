import {
  createContext,
  useContext,
  useRef,
  useSyncExternalStore,
  type ReactNode,
} from "react";

type SelectionBarSlotStore = {
  subscribe: (listener: () => void) => () => void;
  get: () => ReactNode;
  set: (node: ReactNode) => void;
};

const SelectionBarSlotContext = createContext<SelectionBarSlotStore | null>(
  null,
);

function createStore(): SelectionBarSlotStore {
  let node: ReactNode = null;
  const listeners = new Set<() => void>();
  return {
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    get() {
      return node;
    },
    set(next) {
      node = next;
      listeners.forEach((listener) => listener());
    },
  };
}

/** Shares one selection bar between the menu that owns it and the table that draws it. */
export function SelectionBarSlotProvider({
  children,
}: {
  children: ReactNode;
}) {
  const store = useRef<SelectionBarSlotStore | null>(null);
  if (store.current === null) store.current = createStore();

  return (
    <SelectionBarSlotContext.Provider value={store.current}>
      {children}
    </SelectionBarSlotContext.Provider>
  );
}

export function useSelectionBarSlotStore() {
  return useContext(SelectionBarSlotContext);
}

export function useSelectionBarSlotNode(): ReactNode {
  const store = useSelectionBarSlotStore();
  return useSyncExternalStore(
    store?.subscribe ?? subscribeNoop,
    store?.get ?? getNull,
    store?.get ?? getNull,
  );
}

function subscribeNoop() {
  return () => undefined;
}

function getNull() {
  return null;
}
