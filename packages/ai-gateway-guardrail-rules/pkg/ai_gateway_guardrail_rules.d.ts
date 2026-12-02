/* tslint:disable */
/* eslint-disable */
/**
 * A matched span in UTF-16 code-unit offsets (JavaScript string indices).
 */
export interface MatchSpan {
    start: number;
    end: number;
}

/**
 * Machine-readable reason a guardrail pattern or rule set failed validation.
 */
export type ValidationErrorCode = "empty_pattern" | "matches_empty_string" | "unicode_not_allowed" | "unsupported_lookaround" | "unsupported_backreference" | "syntax_error" | "size_limit_exceeded" | "invalid_character" | "word_too_long" | "too_many_words";

/**
 * Result of validating a pattern and matching it against sample text.
 */
export interface PreviewResult {
    valid: boolean;
    error?: ValidationError;
    matches: MatchSpan[];
    /**
     * True when preview stopped early to stay within the per-call scan budget.
     */
    truncated: boolean;
}

/**
 * Result of validating and previewing a keyword list against sample text.
 */
export interface ContainsWordsPreviewResult {
    valid: boolean;
    error?: ValidationError;
    word_count: number;
    matches: MatchSpan[];
    /**
     * True when preview stopped early to stay within the per-call scan budget.
     */
    truncated: boolean;
}

/**
 * Result of validating, NFC-normalizing, deduplicating, and compiling a
 * keyword list into a single ASCII-boundary regex pattern.
 */
export interface ContainsWordsResult {
    ok: boolean;
    words: string[];
    pattern?: string;
    error?: ValidationError;
    set_bytes?: number;
}

export interface Report {
    ok: boolean;
    rules: RuleResult[];
    set_error?: ValidationError;
    set_bytes?: number;
}

export interface RuleResult {
    index: number;
    error?: ValidationError;
}

export interface ValidationError {
    code: ValidationErrorCode;
    message: string;
}


/**
 * Validates, NFC-normalizes, deduplicates, and compiles a keyword list.
 */
export function compile_contains_words(words: string[], max_words?: number | null, max_word_length?: number | null, max_bytes?: number | null): ContainsWordsResult;

/**
 * Returns whether two keyword lists compile to the same folded rule set.
 */
export function contains_words_equal(a: string[], b: string[]): boolean;

/**
 * Validates a single pattern and returns UTF-16 match spans against `text`.
 */
export function preview(pattern: string, text: string, max_bytes: number): PreviewResult;

/**
 * Validates and previews a keyword list against `text` with UTF-16 spans.
 */
export function preview_contains_words(words: string[], text: string, max_words: number, max_word_length: number, max_bytes: number): ContainsWordsPreviewResult;

/**
 * Validates guardrail patterns against a combined compiled NFA limit `max_bytes`.
 */
export function validate(patterns: string[], max_bytes: number): Report;
