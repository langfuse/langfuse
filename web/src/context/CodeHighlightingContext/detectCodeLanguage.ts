import hljs from "highlight.js/lib/core";
import json from "highlight.js/lib/languages/json";
import javascript from "highlight.js/lib/languages/javascript";
import typescript from "highlight.js/lib/languages/typescript";
import python from "highlight.js/lib/languages/python";
import sql from "highlight.js/lib/languages/sql";
import yaml from "highlight.js/lib/languages/yaml";
import xml from "highlight.js/lib/languages/xml";
import css from "highlight.js/lib/languages/css";
import markdown from "highlight.js/lib/languages/markdown";
import { type DetectCodeLanguage } from "./CodeHighlightingContext.pure";

const detector = hljs.newInstance();
for (const [language, grammar] of Object.entries({
  json,
  javascript,
  typescript,
  python,
  sql,
  yaml,
  xml,
  css,
  markdown,
})) {
  detector.registerLanguage(language, grammar);
}

export const detectCodeLanguage: DetectCodeLanguage = (code) =>
  detector.highlightAuto(code).language;
