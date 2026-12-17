import { useContext, useEffect, useState } from "react";
import {
  PrismContext,
  type ExtraPrismGrammar,
} from "@/src/context/PrismContext/PrismContext.pure";

export function usePrismGrammarReady(language: string) {
  const loadGrammar = useContext(PrismContext);
  const grammar = language === "sh" || language === "shell" ? "bash" : language;
  const extraGrammar =
    grammar === "bash" || grammar === "toml" ? grammar : null;
  const [readyGrammar, setReadyGrammar] = useState<ExtraPrismGrammar | null>(
    null,
  );

  useEffect(() => {
    if (!extraGrammar || !loadGrammar) return;
    let active = true;
    loadGrammar(extraGrammar).then(
      () => {
        if (active) setReadyGrammar(extraGrammar);
      },
      () => {
        // Keep the plain-text fallback. A later request can retry.
      },
    );
    return () => {
      active = false;
    };
  }, [extraGrammar, loadGrammar]);

  if (!loadGrammar) {
    throw new Error("usePrismGrammarReady requires a PrismProvider");
  }
  return extraGrammar === null || extraGrammar === readyGrammar;
}
