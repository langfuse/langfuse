import { describe, expect, it } from "vitest";
import {
  PricingTierInputSchema,
  validatePricingTiers,
  validateRegexPattern,
} from "./validation";

describe("model pricing usage_detail_pattern validation", () => {
  it("accepts default and realistic custom usage detail patterns", () => {
    const validPatterns = [
      "(input|prompt|cached)",
      "(input|cache_write)",
      "(input)",
      "^input",
      "^(input|prompt)",
      "_cache",
      ".*",
      "^input_cache_creation_(5m|1h)$",
      "^(input|prompt)_[a-z0-9_]{1,32}$",
      "^\\w+_\\w+_\\w+$",
      "^cache_write_\\d{1,4}m$",
      "literal\\{10000\\}",
      "[a{10000}]",
      "^😀$",
    ];

    for (const pattern of validPatterns) {
      expect(() => validateRegexPattern(pattern)).not.toThrow();
    }
  });

  it("rejects patterns with excessive repetitions or unsupported features", () => {
    const rejectedByRe2 = [
      "a{1001}",
      "a{10000}",
      ".{50000}",
      "[a-z0-9_]{10000}",
      "(a|b{100}){100}",
      "(?=input)input",
      "(a)\\1",
    ];

    for (const pattern of rejectedByRe2) {
      expect(() => validateRegexPattern(pattern)).toThrow(
        "too complex or uses unsupported regex features",
      );
    }
  });

  it("rejects patterns exceeding the compiled RE2 program size limit", () => {
    const oversizedPatterns = [
      "a{500}",
      ".{500}",
      "\\w{500}",
      "\\p{L}{500}",
      "[[:alpha:]]{500}",
      "(?:input|output){100}",
      ".{100}".repeat(6),
    ];

    for (const pattern of oversizedPatterns) {
      expect(() => validateRegexPattern(pattern)).toThrow(
        "exceeds maximum compiled size",
      );
    }
  });

  it("enforces regex limits through PricingTierInputSchema and validatePricingTiers", () => {
    const parsed = PricingTierInputSchema.safeParse({
      name: "Expensive tier",
      isDefault: false,
      priority: 1,
      conditions: [
        {
          usageDetailPattern: "\\w{1000}",
          operator: "gt",
          value: 0,
          caseSensitive: false,
        },
      ],
      prices: { input: 0.01 },
    });

    expect(parsed.success).toBe(false);

    const validation = validatePricingTiers([
      {
        name: "Standard",
        isDefault: true,
        priority: 0,
        conditions: [],
        prices: { input: 0.01 },
      },
      {
        name: "Large",
        isDefault: false,
        priority: 1,
        conditions: [
          {
            usageDetailPattern: "(a|b{100}){100}",
            operator: "gt",
            value: 1000,
            caseSensitive: false,
          },
        ],
        prices: { input: 0.02 },
      },
    ]);

    expect(validation.valid).toBe(false);
    if (!validation.valid) {
      expect(validation.error).toContain("Invalid regex pattern");
    }
  });
});
