import safeRegex from "safe-regex2";
import { z } from "zod";

// Limits aligned with the AI gateway's Rust `regex` crate (128 KiB per-pattern
// NFA budget, matching guardrail rules). `safe-regex2` checks backtracking only
// and does not bound repetition expansion or Unicode class NFA growth.
const MAX_REGEX_PATTERN_LENGTH = 200;
const MAX_REGEX_QUANTIFIER_REPETITIONS = 100;
const MAX_REGEX_ESTIMATED_COMPILED_BYTES = 128 * 1024;
const MAX_REGEX_ESTIMATED_COMPILED_KIB =
  MAX_REGEX_ESTIMATED_COMPILED_BYTES / 1024;

// Conservative Thompson NFA byte weights calibrated against `regex-automata`
// with Unicode mode enabled (matching `ai-gateway/src/spend/cost.rs`).
const BASE_COMPILED_BYTES = 576;
const LITERAL_BYTES = 48;
const DOT_BYTES = 256;
const CHAR_CLASS_BASE_BYTES = 64;
const CHAR_CLASS_ITEM_BYTES = 24;
const UNICODE_RANGE_BYTES = 512;
const UNICODE_SPACE_BYTES = 1_024;
const UNICODE_DIGIT_BYTES = 5_120;
const UNICODE_WORD_BYTES = 16 * 1024;
const UNICODE_PROPERTY_BYTES = 16 * 1024;
const GROUP_OVERHEAD_BYTES = 64;
const QUANTIFIER_OVERHEAD_BYTES = 48;

const BOUNDED_QUANTIFIER_REGEX = /^\{(\d+)(?:,(\d*))?\}/;
const POSIX_CHAR_CLASS_REGEX = /^\[:\^?[a-z]+:\]/;
const HEX_ESCAPE_4_REGEX = /^[0-9a-fA-F]{4}/;
const HEX_ESCAPE_2_REGEX = /^[0-9a-fA-F]{2}/;
const UNICODE_BRACE_ESCAPE_REGEX = /^\{([0-9a-fA-F]+)\}/;

const COMPILED_SIZE_LIMIT_ERROR_MESSAGE = `Pattern exceeds maximum compiled size of ${MAX_REGEX_ESTIMATED_COMPILED_KIB} KiB. Please simplify your regex.`;

/**
 * Shared validation for pricing tier regex patterns and conditions
 * Used by both Public API and tRPC routes
 */

/**
 * Validates a regex pattern for safety and correctness
 * @throws Error with descriptive message if pattern is invalid
 */
export function validateRegexPattern(pattern: string): void {
  // Length check
  if (pattern.length > MAX_REGEX_PATTERN_LENGTH) {
    throw new Error(
      `Pattern exceeds maximum length of ${MAX_REGEX_PATTERN_LENGTH} characters`,
    );
  }

  // Check for empty pattern
  if (pattern.length === 0) {
    throw new Error("Pattern cannot be empty");
  }

  // Syntax check
  try {
    new RegExp(pattern);
  } catch (e) {
    throw new Error(
      `Invalid regex syntax: ${e instanceof Error ? e.message : String(e)}`,
    );
  }

  // Safety check (catastrophic backtracking)
  if (!safeRegex(pattern)) {
    throw new Error(
      "Pattern may cause catastrophic backtracking. Please simplify your regex.",
    );
  }

  // Compiled size and bounded-repetition check for Rust `regex` compatibility
  estimateCompiledRegexBytes(pattern);
}

const UsageDetailPatternSchema = z
  .string()
  .min(1, "Pattern cannot be empty")
  .max(
    MAX_REGEX_PATTERN_LENGTH,
    `Pattern exceeds maximum length of ${MAX_REGEX_PATTERN_LENGTH} characters`,
  )
  .superRefine((pattern, ctx) => {
    if (pattern.length === 0 || pattern.length > MAX_REGEX_PATTERN_LENGTH) {
      return;
    }

    try {
      validateRegexPattern(pattern);
    } catch (error) {
      ctx.addIssue({
        code: "custom",
        message: `Invalid regex pattern: ${
          error instanceof Error ? error.message : String(error)
        }`,
      });
    }
  });

export const PricingTierUsageConditionSchema = z.object({
  usageDetailPattern: UsageDetailPatternSchema,
  operator: z.enum(["gt", "gte", "lt", "lte", "eq", "neq"]),
  value: z.number().nonnegative(),
  caseSensitive: z.boolean().default(false),
});

export const PricingTierAttributeConditionSchema = z.object({
  source: z.enum(["model_parameters", "metadata"]),
  key: z.string().min(1, "Key cannot be empty").max(200),
  operator: z.literal("in"),
  values: z.array(z.string().min(1, "Value cannot be empty")).min(1),
});

/**
 * Pricing-specific condition union. Usage conditions preserve their established
 * persisted shape; observation attributes use an explicit exact-match shape.
 */
export const PricingTierConditionSchema = z.union([
  PricingTierUsageConditionSchema,
  PricingTierAttributeConditionSchema,
]);

export type PricingTierCondition = z.infer<typeof PricingTierConditionSchema>;

/**
 * Pricing tier input schema (for creation - no ID)
 * Used when creating new tiers via API or tRPC
 */
export const PricingTierInputSchema = z.object({
  // Trimmed before every later check, so a name differing only by whitespace
  // cannot pass uniqueness and then render as an identical label.
  name: z
    .string()
    .trim()
    .min(1, "Name cannot be empty")
    .max(100, "Name exceeds maximum length of 100 characters"),
  isDefault: z.boolean().default(false),
  priority: z
    .number()
    .int("Priority must be an integer")
    .min(0, "Priority must be non-negative")
    .max(999, "Priority cannot exceed 999"),
  conditions: z.array(PricingTierConditionSchema),
  prices: z.record(
    z.string(),
    z.number().nonnegative("Price must be non-negative"),
  ),
});

export type PricingTierInput = z.infer<typeof PricingTierInputSchema>;

/**
 * Indexes of entries whose name repeats an earlier one, with that name. The
 * first occurrence is not reported — it is the later one that is the duplicate.
 *
 * Shared with the model form so a duplicate means the same thing in the UI and
 * at the API boundary; the form needs the index to anchor a field error, the
 * API only needs to know that one exists.
 */
export function duplicateNameIndexes(
  entries: { name: string }[],
): [number, string][] {
  const seen = new Set<string>();
  const duplicates: [number, string][] = [];
  entries.forEach((entry, index) => {
    if (seen.has(entry.name)) duplicates.push([index, entry.name]);
    seen.add(entry.name);
  });
  return duplicates;
}

/** Indexes of non-default tiers with no condition, which can never match. */
export function tiersMissingConditions(
  tiers: { isDefault?: boolean; conditions: unknown[] }[],
): number[] {
  return tiers.flatMap((tier, index) =>
    !tier.isDefault && tier.conditions.length === 0 ? [index] : [],
  );
}

/**
 * Validates an array of pricing tiers
 * Ensures:
 * - Exactly one default tier
 * - Unique priorities
 * - Unique names
 * - Default tier has priority 0 and empty conditions
 */
export function validatePricingTiers(
  tiers: PricingTierInput[],
): { valid: true } | { valid: false; error: string } {
  if (tiers.length === 0) {
    return { valid: false, error: "At least one pricing tier is required" };
  }

  // Check for exactly one default tier
  const defaultTiers = tiers.filter((t) => t.isDefault);
  if (defaultTiers.length === 0) {
    return {
      valid: false,
      error: "Exactly one pricing tier must have isDefault: true",
    };
  }
  if (defaultTiers.length > 1) {
    return {
      valid: false,
      error:
        "Only one pricing tier can have isDefault: true, found " +
        defaultTiers.length,
    };
  }

  // Validate default tier has priority 0 and empty conditions
  const defaultTier = defaultTiers[0];
  if (defaultTier.priority !== 0) {
    return {
      valid: false,
      error: "Default pricing tier must have priority: 0",
    };
  }
  if (defaultTier.conditions.length > 0) {
    return {
      valid: false,
      error: "Default pricing tier must have empty conditions array",
    };
  }

  // Validate non-default tiers have at least 1 condition
  const missingConditions = tiersMissingConditions(tiers);
  if (missingConditions.length > 0) {
    return {
      valid: false,
      error: `Non-default pricing tier "${tiers[missingConditions[0]].name}" must have at least one condition`,
    };
  }

  // Check for unique priorities
  const priorities = tiers.map((t) => t.priority);
  const uniquePriorities = new Set(priorities);
  if (priorities.length !== uniquePriorities.size) {
    return {
      valid: false,
      error: "Pricing tier priorities must be unique within a model",
    };
  }

  // Check for unique names
  if (duplicateNameIndexes(tiers).length > 0) {
    return { valid: false, error: "Pricing tier names must be unique" };
  }

  // Validate all usage-detail conditions have valid regex patterns
  for (const tier of tiers) {
    for (const condition of tier.conditions) {
      const pattern =
        "usageDetailPattern" in condition ? condition.usageDetailPattern : null;
      if (pattern === null) continue;

      try {
        validateRegexPattern(pattern);
      } catch (error) {
        return {
          valid: false,
          error: `Invalid regex pattern in tier "${tier.name}": ${
            error instanceof Error ? error.message : String(error)
          }`,
        };
      }
    }
  }

  // Validate all tiers have at least one price
  for (const tier of tiers) {
    if (Object.keys(tier.prices).length === 0) {
      return {
        valid: false,
        error: `Pricing tier "${tier.name}" must have at least one price defined`,
      };
    }
  }

  // Validate all tiers have the same usage keys
  if (tiers.length > 1) {
    const defaultTierForKeys = tiers.find((t) => t.isDefault);
    if (!defaultTierForKeys) {
      return { valid: false, error: "No default tier found" };
    }

    const defaultKeys = Object.keys(defaultTierForKeys.prices).sort();

    for (const tier of tiers) {
      if (tier.isDefault) continue;

      const tierKeys = Object.keys(tier.prices).sort();

      // Check if keys match
      if (
        defaultKeys.length !== tierKeys.length ||
        !defaultKeys.every((key, index) => key === tierKeys[index])
      ) {
        return {
          valid: false,
          error: `Pricing tier "${tier.name}" must have the same usage keys as the default tier. Expected: [${defaultKeys.join(", ")}], Got: [${tierKeys.join(", ")}]`,
        };
      }
    }
  }

  return { valid: true };
}

/**
 * Validates that pricing tiers can be used with flat prices
 * Returns error if both are provided
 */
export function validatePricingMethod(params: {
  hasFlatPrices: boolean;
  hasPricingTiers: boolean;
}): { valid: true } | { valid: false; error: string } {
  const { hasFlatPrices, hasPricingTiers } = params;

  if (hasFlatPrices && hasPricingTiers) {
    return {
      valid: false,
      error:
        "Cannot provide both flat prices (inputPrice/outputPrice/totalPrice) and pricingTiers",
    };
  }

  if (!hasFlatPrices && !hasPricingTiers) {
    return {
      valid: false,
      error:
        "Must provide either flat prices (inputPrice/outputPrice/totalPrice) OR pricingTiers",
    };
  }

  return { valid: true };
}

function estimateCompiledRegexBytes(pattern: string): number {
  const state: ParserState = { pattern, index: 0 };
  const bodyBytes = parseAlternation(state, false);
  return addCompiledBytes(BASE_COMPILED_BYTES, bodyBytes);
}

function parseAlternation(
  state: ParserState,
  stopAtCloseParen: boolean,
): number {
  let totalBytes = parseSequence(state, stopAtCloseParen);

  while (
    state.index < state.pattern.length &&
    state.pattern[state.index] === "|"
  ) {
    state.index += 1;
    totalBytes = addCompiledBytes(totalBytes, GROUP_OVERHEAD_BYTES);
    totalBytes = addCompiledBytes(
      totalBytes,
      parseSequence(state, stopAtCloseParen),
    );
  }

  return totalBytes;
}

function parseSequence(state: ParserState, stopAtCloseParen: boolean): number {
  let totalBytes = 0;

  while (state.index < state.pattern.length) {
    const ch = state.pattern[state.index];
    if (ch === "|" || (stopAtCloseParen && ch === ")")) {
      break;
    }

    const atomBytes = parseAtom(state);
    const quantifiedBytes = applyQuantifier(state, atomBytes);
    totalBytes = addCompiledBytes(totalBytes, quantifiedBytes);
  }

  return totalBytes;
}

function parseAtom(state: ParserState): number {
  const ch = state.pattern[state.index];
  if (ch === "(") {
    state.index += 1;
    skipGroupPrefix(state);
    const innerBytes = parseAlternation(state, true);
    if (state.pattern[state.index] === ")") {
      state.index += 1;
    }
    return addCompiledBytes(GROUP_OVERHEAD_BYTES, innerBytes);
  }
  if (ch === "[") {
    return parseCharClass(state);
  }
  if (ch === "\\") {
    return parseEscape(state);
  }
  if (ch === ".") {
    state.index += 1;
    return DOT_BYTES;
  }

  state.index += 1;
  return LITERAL_BYTES;
}

function skipGroupPrefix(state: ParserState): void {
  if (state.pattern[state.index] !== "?") {
    return;
  }
  state.index += 1;

  const next = state.pattern[state.index];
  if (next === ":" || next === "=" || next === "!") {
    state.index += 1;
    return;
  }
  if (next === "<") {
    const lookbehind = state.pattern[state.index + 1];
    if (lookbehind === "=" || lookbehind === "!") {
      state.index += 2;
      return;
    }
    const closeIndex = state.pattern.indexOf(">", state.index + 1);
    state.index = closeIndex === -1 ? state.index + 1 : closeIndex + 1;
    return;
  }

  while (
    state.index < state.pattern.length &&
    /[a-zA-Z-]/.test(state.pattern[state.index] ?? "")
  ) {
    state.index += 1;
  }
  if (state.pattern[state.index] === ":") {
    state.index += 1;
  }
}

function parseCharClass(state: ParserState): number {
  state.index += 1;
  let bytes = CHAR_CLASS_BASE_BYTES;

  if (state.pattern[state.index] === "^") {
    state.index += 1;
  }
  if (state.pattern[state.index] === "]") {
    state.index += 1;
    bytes = addCompiledBytes(bytes, CHAR_CLASS_ITEM_BYTES);
  }

  while (
    state.index < state.pattern.length &&
    state.pattern[state.index] !== "]"
  ) {
    if (state.pattern[state.index] === "\\") {
      bytes = addCompiledBytes(bytes, parseEscape(state));
      continue;
    }

    const posixMatch = POSIX_CHAR_CLASS_REGEX.exec(
      state.pattern.slice(state.index),
    );
    if (posixMatch) {
      state.index += posixMatch[0].length;
      bytes = addCompiledBytes(bytes, UNICODE_WORD_BYTES);
      continue;
    }

    const code = state.pattern.charCodeAt(state.index);
    state.index += 1;
    bytes = addCompiledBytes(
      bytes,
      code > 0x7f ? UNICODE_RANGE_BYTES : CHAR_CLASS_ITEM_BYTES,
    );
  }

  if (state.pattern[state.index] === "]") {
    state.index += 1;
  }
  return bytes;
}

function parseEscape(state: ParserState): number {
  state.index += 1;
  const next = state.pattern[state.index];
  if (next === undefined) {
    return LITERAL_BYTES;
  }
  state.index += 1;

  if (next === "w" || next === "W") {
    return UNICODE_WORD_BYTES;
  }
  if (next === "d" || next === "D") {
    return UNICODE_DIGIT_BYTES;
  }
  if (next === "s" || next === "S") {
    return UNICODE_SPACE_BYTES;
  }
  if (next === "p" || next === "P") {
    const ch = state.pattern[state.index];
    if (ch === "{") {
      const closeIndex = state.pattern.indexOf("}", state.index + 1);
      state.index = closeIndex === -1 ? state.index + 1 : closeIndex + 1;
      return UNICODE_PROPERTY_BYTES;
    }
    if (ch !== undefined && /[a-zA-Z]/.test(ch)) {
      state.index += 1;
      return UNICODE_PROPERTY_BYTES;
    }
    return LITERAL_BYTES;
  }
  if (next === "u") {
    const remaining = state.pattern.slice(state.index);
    const braceMatch = UNICODE_BRACE_ESCAPE_REGEX.exec(remaining);
    if (braceMatch) {
      state.index += braceMatch[0].length;
      return Number.parseInt(braceMatch[1] ?? "0", 16) > 0x7f
        ? UNICODE_RANGE_BYTES
        : LITERAL_BYTES;
    }
    const hexMatch = HEX_ESCAPE_4_REGEX.exec(remaining);
    if (hexMatch) {
      state.index += hexMatch[0].length;
      return Number.parseInt(hexMatch[0], 16) > 0x7f
        ? UNICODE_RANGE_BYTES
        : LITERAL_BYTES;
    }
    return LITERAL_BYTES;
  }
  if (next === "x") {
    const hexMatch = HEX_ESCAPE_2_REGEX.exec(state.pattern.slice(state.index));
    if (hexMatch) {
      state.index += hexMatch[0].length;
      return Number.parseInt(hexMatch[0], 16) > 0x7f
        ? UNICODE_RANGE_BYTES
        : LITERAL_BYTES;
    }
    return LITERAL_BYTES;
  }
  if (next === "k" && state.pattern[state.index] === "<") {
    const closeIndex = state.pattern.indexOf(">", state.index + 1);
    if (closeIndex !== -1) {
      state.index = closeIndex + 1;
    }
    return LITERAL_BYTES;
  }

  return LITERAL_BYTES;
}

function applyQuantifier(state: ParserState, atomBytes: number): number {
  const ch = state.pattern[state.index];
  if (ch === "*" || ch === "+" || ch === "?") {
    state.index += 1;
    if (state.pattern[state.index] === "?") {
      state.index += 1;
    }
    return addCompiledBytes(atomBytes, QUANTIFIER_OVERHEAD_BYTES);
  }
  if (ch !== "{") {
    return atomBytes;
  }

  const match = BOUNDED_QUANTIFIER_REGEX.exec(state.pattern.slice(state.index));
  if (!match) {
    return atomBytes;
  }

  const min = Number(match[1]);
  const hasComma = match[2] !== undefined;
  const max = hasComma && match[2] !== "" ? Number(match[2]) : null;
  if (
    min > MAX_REGEX_QUANTIFIER_REPETITIONS ||
    (max !== null && max > MAX_REGEX_QUANTIFIER_REPETITIONS)
  ) {
    throw new Error(
      `Pattern repetition count exceeds maximum of ${MAX_REGEX_QUANTIFIER_REPETITIONS}`,
    );
  }

  state.index += match[0].length;
  if (state.pattern[state.index] === "?") {
    state.index += 1;
  }

  let copies = min;
  if (max !== null) {
    copies = max;
  } else if (hasComma) {
    copies = min + 1;
  }

  const repeatedBytes = atomBytes * Math.max(1, copies);
  if (repeatedBytes > MAX_REGEX_ESTIMATED_COMPILED_BYTES) {
    throw new Error(COMPILED_SIZE_LIMIT_ERROR_MESSAGE);
  }
  return addCompiledBytes(repeatedBytes, QUANTIFIER_OVERHEAD_BYTES);
}

function addCompiledBytes(current: number, delta: number): number {
  const next = current + delta;
  if (next > MAX_REGEX_ESTIMATED_COMPILED_BYTES) {
    throw new Error(COMPILED_SIZE_LIMIT_ERROR_MESSAGE);
  }
  return next;
}

type ParserState = {
  pattern: string;
  index: number;
};
