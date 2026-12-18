import { type FieldPath, type FieldValues } from "react-hook-form";

import {
  formatValidationIssueLine,
  getValidationIssues,
  type ValidationIssue,
} from "@/src/features/form-validation/validationIssues";
import { getTrpcErrorCode } from "@/src/utils/api";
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
  /** Field that shows a tRPC `CONFLICT`, such as a name that is already taken. */
  conflictField?: FieldPath<TFieldValues>;
};

/**
 * Resolves the field that shows an issue: the longest prefix of its path
 * listed in `fieldPaths`, otherwise the top-level form field. Nested value
 * paths such as `filter.0.value` are not used by default because no control
 * may render them, which would hide the message.
 */
function resolveField<TFieldValues extends FieldValues>(
  path: ValidationIssue["path"],
  { isField, fieldPaths }: GetFormErrorsOptions<TFieldValues>,
): {
  name: FieldPath<TFieldValues>;
  nestedPath: ValidationIssue["path"];
} | null {
  const segments = path.map(String);
  for (let length = segments.length; length > 0; length--) {
    const candidate = segments.slice(0, length).join(".");
    if (fieldPaths && Object.hasOwn(fieldPaths, candidate)) {
      const name = fieldPaths[candidate];
      return name ? { name, nestedPath: path.slice(length) } : null;
    }
  }
  const [topLevel] = segments;
  return topLevel !== undefined && isField(topLevel)
    ? { name: topLevel, nestedPath: path.slice(1) }
    : null;
}

/**
 * Splits a failed submission into messages for individual fields and one
 * form-level message. Validation issues go to the fields that edit their
 * paths, naming the nested part when the issue is deeper than the field;
 * other issues and non-validation failures become the form-level message,
 * which is always readable and never raw JSON.
 */
export function getFormErrors<TFieldValues extends FieldValues>(
  error: unknown,
  options: GetFormErrorsOptions<TFieldValues>,
): FormErrors<TFieldValues> {
  const issues = getValidationIssues(error);
  if (!issues) {
    const message = formatInlineActionError(error, options.fallback);
    if (options.conflictField && getTrpcErrorCode(error) === "CONFLICT") {
      return {
        fieldErrors: [{ name: options.conflictField, message }],
        formError: null,
        summary: message,
      };
    }
    return { fieldErrors: [], formError: message, summary: message };
  }

  const fieldErrors: FormErrors<TFieldValues>["fieldErrors"] = [];
  const unmappedIssues: ValidationIssue[] = [];
  for (const issue of issues) {
    const field = resolveField(issue.path, options);
    if (field === null) {
      unmappedIssues.push(issue);
    } else if (!fieldErrors.some(({ name }) => name === field.name)) {
      fieldErrors.push({
        name: field.name,
        message: formatValidationIssueLine({
          path: field.nestedPath,
          message: issue.message,
        }),
      });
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
