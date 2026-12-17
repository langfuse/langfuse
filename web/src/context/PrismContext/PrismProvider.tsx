import { type PropsWithChildren } from "react";
import { PrismContext, type ExtraPrismGrammar } from "./PrismContext.pure";

const grammarLoaders = {
  bash: () => import("refractor/bash"),
  toml: () => import("refractor/toml"),
};

// The registry is shared, so deduplicate requests across provider instances.
const grammarRequests = new Map<ExtraPrismGrammar, Promise<void>>();

function loadGrammar(grammar: ExtraPrismGrammar) {
  const pending = grammarRequests.get(grammar);
  if (pending) return pending;

  const request = Promise.all([
    import("prism-react-renderer"),
    grammarLoaders[grammar](),
  ])
    .then(([{ Prism }, { default: register }]) => {
      register(Prism);
    })
    .catch((error: unknown) => {
      grammarRequests.delete(grammar);
      throw error;
    });
  grammarRequests.set(grammar, request);
  return request;
}

export function PrismProvider({ children }: PropsWithChildren) {
  return (
    <PrismContext.Provider value={loadGrammar}>
      {children}
    </PrismContext.Provider>
  );
}
