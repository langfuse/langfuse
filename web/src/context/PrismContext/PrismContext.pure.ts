import { createContext } from "react";

export type ExtraPrismGrammar = "bash" | "toml";

export const PrismContext = createContext<
  ((grammar: ExtraPrismGrammar) => Promise<void>) | null
>(null);
