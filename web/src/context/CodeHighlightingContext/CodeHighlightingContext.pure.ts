import { createContext } from "react";

export type ExtraPrismGrammar = "bash" | "toml";

export type DetectCodeLanguage = (code: string) => string | undefined;

export const CodeHighlightingContext = createContext<{
  loadPrismGrammar: (grammar: ExtraPrismGrammar) => Promise<void>;
  loadLanguageDetector: () => Promise<DetectCodeLanguage>;
} | null>(null);
