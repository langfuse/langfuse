import { recordIncrement } from "../instrumentation";

/**
 * Counter of failed query compilations, one increment per error raised.
 * @internal
 */
export const QUERY_COMPILE_ERROR_METRIC = "langfuse.query_ast.compile_error";

/** Bounded `kind` tag of a `QueryCompileError`. */
export type QueryCompileErrorKind =
  | "other"
  | "unscoped_relation"
  | "type_compatibility"
  | "missing_lowering";

/** Bounded `kind` tag of an `InvalidRequestError` from predicate validation. */
type PredicateValidationErrorKind =
  | "unknown_field"
  | "invalid_operator"
  | "empty_value"
  | "missing_search_token";

type CompileErrorTags =
  | { error_class: "QueryCompileError"; kind: QueryCompileErrorKind }
  | {
      error_class: "InvalidRequestError";
      kind: PredicateValidationErrorKind;
    };

/**
 * Counts one compile failure. `QueryCompileError` counts itself on
 * construction; predicate validation calls this before throwing its
 * `InvalidRequestError`, a class the rest of the app uses for other input.
 */
export function recordQueryCompileError(tags: CompileErrorTags): void {
  recordIncrement(QUERY_COMPILE_ERROR_METRIC, 1, tags);
}

export class QueryCompileError extends Error {
  readonly kind: QueryCompileErrorKind;

  constructor(message: string, kind: QueryCompileErrorKind = "other") {
    super(message);
    this.name = "QueryCompileError";
    this.kind = kind;
    recordQueryCompileError({ error_class: "QueryCompileError", kind });
  }
}

export class UnscopedRelationError extends QueryCompileError {
  constructor(message: string) {
    super(message, "unscoped_relation");
    this.name = "UnscopedRelationError";
  }
}

export class TypeCompatibilityError extends QueryCompileError {
  constructor(message: string) {
    super(message, "type_compatibility");
    this.name = "TypeCompatibilityError";
  }
}
