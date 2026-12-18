import { useContext, useEffect, useState } from "react";
import {
  CodeHighlightingContext,
  type DetectCodeLanguage,
} from "./CodeHighlightingContext.pure";

export function useCodeLanguageDetector(enabled: boolean) {
  const loadLanguageDetector = useContext(
    CodeHighlightingContext,
  )?.loadLanguageDetector;
  const [detectLanguage, setDetectLanguage] =
    useState<DetectCodeLanguage | null>(null);

  useEffect(() => {
    if (!enabled || !loadLanguageDetector) return;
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
  }, [enabled, loadLanguageDetector]);

  if (!loadLanguageDetector) {
    throw new Error(
      "useCodeLanguageDetector requires a CodeHighlightingProvider",
    );
  }
  return detectLanguage;
}
