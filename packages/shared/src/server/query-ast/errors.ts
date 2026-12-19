import { recordIncrement } from "../instrumentation";

/**
 * Counter of failed query compilations, one increment per `QueryCompileError`
 * constructed, tagged by `kind`.
 * @internal
 */
export const QUERY_COMPILE_ERROR_METRIC = "langfuse.query_ast.compile_error";

type QueryCompileErrorKind =
  | "other"
  | "unscoped_relation"
  | "type_compatibility"
  | "missing_lowering";

/**
 * The compiler refused to build SQL, a code fault rather than bad input.
 * Counts itself on construction: nothing catches it to fall back, so one
 * instance is one failed query.
 */
export class QueryCompileError extends Error {
  constructor(message: string, kind: QueryCompileErrorKind = "other") {
    super(message);
    this.name = "QueryCompileError";
    recordIncrement(QUERY_COMPILE_ERROR_METRIC, 1, { kind });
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
