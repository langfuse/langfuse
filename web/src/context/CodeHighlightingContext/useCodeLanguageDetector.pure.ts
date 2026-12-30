import { useContext, useEffect, useState } from "react";
import {
  CodeHighlightingContext,
  type DetectCodeLanguage,
} from "./CodeHighlightingContext.pure";

export function useCodeLanguageDetector(enabled: boolean) {
  const highlighting = useContext(CodeHighlightingContext);
  const loadLanguageDetector = highlighting?.loadLanguageDetector;
  const cachedDetector = highlighting?.getLanguageDetector();
  const [detectLanguage, setDetectLanguage] =
    useState<DetectCodeLanguage | null>(null);

  useEffect(() => {
    if (!enabled || !loadLanguageDetector || cachedDetector) return;
    let active = true;
    loadLanguageDetector().then(
      (detect) => {
        if (active) setDetectLanguage(() => detect);
      },
      () => {
        // Leave the preview as plain text if the detector cannot load.
      },
    );
    return () => {
      active = false;
    };
  }, [enabled, loadLanguageDetector, cachedDetector]);

  if (!loadLanguageDetector) {
    throw new Error(
      "useCodeLanguageDetector requires a CodeHighlightingProvider",
    );
  }
  return cachedDetector ?? detectLanguage;
}
