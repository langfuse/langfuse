import { type FieldPath, type FieldValues } from "react-hook-form";

import {
  formatValidationIssueLine,
  getValidationIssues,
  type ValidationIssue,
} from "@/src/features/form-validation/validationIssues";
import { formatInlineActionError } from "@/src/utils/formatInlineActionError";

/**
 * Request input paths (dot-joined, e.g. `config.scoreName`) mapped to the form
 * fields that edit them. A path also covers everything nested below it. `null`
 * keeps that path's issues in the form-level error.
 */
export type ServerFieldPaths<TFieldValues extends FieldValues> = Readonly<
  Record<string, FieldPath<TFieldValues> | null>
>;

type FormErrors<TFieldValues extends FieldValues> = {
  fieldErrors: Array<{ name: FieldPath<TFieldValues>; message: string }>;
  formError: string | null;
  /** Every problem, field and form-level, as readable lines. */
  summary: string;
};

type GetFormErrorsOptions<TFieldValues extends FieldValues> = {
  /** Plain-language copy for a failure that carries no readable message. */
  fallback: string;
  isField: (name: string) => name is FieldPath<TFieldValues>;
  fieldPaths?: ServerFieldPaths<TFieldValues>;
};

/**
 * Resolves the field for an issue path: the longest prefix that is either
 * listed in `fieldPaths` or is a form field itself, so an issue on
 * `categories.1.label` lands on that input and one on `filter.0.value` lands
 * on the `filter` control.
 */
function resolveFieldName<TFieldValues extends FieldValues>(
  path: ValidationIssue["path"],
  { isField, fieldPaths }: GetFormErrorsOptions<TFieldValues>,
): FieldPath<TFieldValues> | null {
  const segments = path.map(String);
  for (let length = segments.length; length > 0; length--) {
    const candidate = segments.slice(0, length).join(".");
    if (fieldPaths && Object.hasOwn(fieldPaths, candidate)) {
      return fieldPaths[candidate] ?? null;
    }
    if (isField(candidate)) return candidate;
  }
  return null;
}

/**
 * Splits a failed submission into messages for individual fields and one
 * form-level message. Validation issues go to the fields that edit their
 * paths; other issues and non-validation failures become the form-level
 * message, which is always readable and never raw JSON.
 */
export function getFormErrors<TFieldValues extends FieldValues>(
  error: unknown,
  options: GetFormErrorsOptions<TFieldValues>,
): FormErrors<TFieldValues> {
  const issues = getValidationIssues(error);
  if (!issues) {
    const formError = formatInlineActionError(error, options.fallback);
    return { fieldErrors: [], formError, summary: formError };
  }

  const fieldErrors: FormErrors<TFieldValues>["fieldErrors"] = [];
  const unmappedIssues: ValidationIssue[] = [];
  for (const issue of issues) {
    const name = resolveFieldName(issue.path, options);
    if (name === null) {
      unmappedIssues.push(issue);
    } else if (!fieldErrors.some((fieldError) => fieldError.name === name)) {
      fieldErrors.push({ name, message: issue.message });
    }
  }

  return {
    fieldErrors,
    formError:
      unmappedIssues.length > 0
        ? unmappedIssues.map(formatValidationIssueLine).join("\n")
        : null,
    summary: issues.map(formatValidationIssueLine).join("\n"),
  };
}
