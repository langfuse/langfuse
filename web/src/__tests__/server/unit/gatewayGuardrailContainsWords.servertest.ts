import { preview, validate } from "@langfuse/ai-gateway-guardrail-rules";
import { describe, expect, it } from "vitest";

import { GATEWAY_GUARDRAIL_MAX_RULE_BYTES } from "@/src/features/ai-gateway/constants/gatewayGuardrails";
import {
  asciiCaseFold,
  compileGuardrailConfigPatterns,
  deduplicateContainsWords,
  GATEWAY_GUARDRAIL_CONTAINS_WORD_INVALID_TEXT_MESSAGE,
  isAllowedContainsWordText,
  validateContainsWordsText,
} from "@/src/features/ai-gateway/types/gatewayGuardrail";

describe("keyword-list contains words", () => {
  it("accepts non-ASCII words and rejects control characters and lone surrogates", () => {
    expect(isAllowedContainsWordText("Zürich")).toBe(true);
    expect(isAllowedContainsWordText("기밀문서")).toBe(true);
    expect(isAllowedContainsWordText("Привет")).toBe(true);
    expect(isAllowedContainsWordText("internal only")).toBe(true);
    expect(isAllowedContainsWordText("hello\u0000world")).toBe(false);
    expect(isAllowedContainsWordText("hello\u0007world")).toBe(false);
    expect(isAllowedContainsWordText("hello\u007Fworld")).toBe(false);
    expect(isAllowedContainsWordText("foo\uD800bar")).toBe(false);
    expect(validateContainsWordsText("Zürich\n기밀문서")).toBeNull();
    expect(validateContainsWordsText("hello\u0000world")).toBe(
      GATEWAY_GUARDRAIL_CONTAINS_WORD_INVALID_TEXT_MESSAGE,
    );
  });

  it("deduplicates with ASCII case folding only", () => {
    expect(asciiCaseFold("Confidential")).toBe("confidential");
    expect(asciiCaseFold("Привет")).toBe("Привет");
    expect(
      deduplicateContainsWords([
        "Confidential",
        "confidential",
        "CONFIDENTIAL",
      ]),
    ).toEqual(["Confidential"]);
    expect(deduplicateContainsWords(["Привет", "ПРИВЕТ", "Привет"])).toEqual([
      "Привет",
      "ПРИВЕТ",
    ]);
    expect(deduplicateContainsWords(["Zürich", "zürich"])).toEqual(["Zürich"]);
  });

  it("compiles non-ASCII keyword lists that match in the Rust WASM engine", () => {
    const patterns = compileGuardrailConfigPatterns({
      containsWords: ["기밀문서", "Zürich", "Привет"],
    });
    expect(patterns).toHaveLength(1);
    const report = validate(patterns, GATEWAY_GUARDRAIL_MAX_RULE_BYTES);
    expect(report.ok).toBe(true);

    const pattern = patterns[0] as string;
    // preview() reports the full regex match, including ASCII-boundary
    // characters. The gateway redactor still isolates __lf_match.
    const matched = (sample: string) => {
      const result = preview(pattern, sample, GATEWAY_GUARDRAIL_MAX_RULE_BYTES);
      expect(result.valid).toBe(true);
      return result.matches.map(({ start, end }) => sample.slice(start, end));
    };

    const hangulHits = matched("기밀문서를 보내 주세요");
    expect(hangulHits.length).toBeGreaterThan(0);
    expect(hangulHits.some((hit) => hit.includes("기밀문서"))).toBe(true);

    const officeHits = matched("Office: Zürich,");
    expect(officeHits.length).toBeGreaterThan(0);
    expect(officeHits.some((hit) => hit.includes("Zürich"))).toBe(true);

    expect(matched("Zürichsee")).toEqual([]);
    expect(matched("ПРИВЕТ")).toEqual([]);
    const cyrillicHits = matched("Say Привет now");
    expect(cyrillicHits.length).toBeGreaterThan(0);
    expect(cyrillicHits.some((hit) => hit.includes("Привет"))).toBe(true);
  });
});
