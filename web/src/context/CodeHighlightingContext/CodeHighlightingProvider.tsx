import { type PropsWithChildren } from "react";
import {
  CodeHighlightingContext,
  type DetectCodeLanguage,
  type ExtraPrismGrammar,
} from "./CodeHighlightingContext.pure";

const grammarLoaders = {
  bash: () => import("refractor/bash"),
  toml: () => import("refractor/toml"),
};

// The registry is shared, so deduplicate requests across provider instances.
const grammarRequests = new Map<ExtraPrismGrammar, Promise<void>>();
const loadedGrammars = new Set<ExtraPrismGrammar>();

function loadPrismGrammar(grammar: ExtraPrismGrammar) {
  const pending = grammarRequests.get(grammar);
  if (pending) return pending;

  const request = Promise.all([
    import("prism-react-renderer"),
    grammarLoaders[grammar](),
  ])
    .then(([{ Prism }, { default: register }]) => {
      register(Prism);
      loadedGrammars.add(grammar);
    })
    .catch((error: unknown) => {
      grammarRequests.delete(grammar);
      throw error;
    });
  grammarRequests.set(grammar, request);
  return request;
}

let detectorRequest: Promise<DetectCodeLanguage> | undefined;
let loadedDetector: DetectCodeLanguage | null = null;

function loadLanguageDetector() {
  if (detectorRequest) return detectorRequest;

  detectorRequest = import("./detectCodeLanguage")
    .then(({ detectCodeLanguage }) => {
      loadedDetector = detectCodeLanguage;
      return detectCodeLanguage;
    })
    .catch((error: unknown) => {
      detectorRequest = undefined;
      throw error;
    });
  return detectorRequest;
}

const codeHighlighting = {
  loadPrismGrammar,
  isPrismGrammarLoaded: (grammar: ExtraPrismGrammar) =>
    loadedGrammars.has(grammar),
  loadLanguageDetector,
  getLanguageDetector: () => loadedDetector,
};

export function CodeHighlightingProvider({ children }: PropsWithChildren) {
  return (
    <CodeHighlightingContext.Provider value={codeHighlighting}>
      {children}
    </CodeHighlightingContext.Provider>
  );
}
