import has from "lodash/has";
import { TRPCClientError } from "@trpc/client";
import { useEffect, useRef, useState, type BaseSyntheticEvent } from "react";
import { ZodRealError } from "zod";
import {
  type FieldPath,
  type FieldValues,
  type UseFormReturn,
} from "react-hook-form";

import { type FormSubmitFeedback } from "@/src/components/design-system/Form/Form";
import {
  getFormErrors,
  type ServerFieldPaths,
} from "@/src/features/form-validation/getFormErrors";
import { getValidationIssues } from "@/src/features/form-validation/validationIssues";
import { reportNonTrpcError } from "@/src/utils/api";
import { trpcErrorToast } from "@/src/utils/trpcErrorToast";
import { resolveToastOperation } from "@/src/utils/trpcToastOperation";

const SUCCESS_TEXT_DURATION_MS = 2_000;

type UseFormSubmissionOptions<
  TFieldValues extends FieldValues,
  TTransformedValues,
> = {
  /**
   * Runs after client-side validation passes. Returning normally counts as
   * success, so guard clauses must throw instead of returning, e.g.
   * `throw createFieldError("timeScope", "Select at least one.")`. Throw (or
   * let a mutation reject) to report failure: validation issues land on
   * fields, anything else becomes the form-level error.
   */
  onSubmit: (values: TTransformedValues) => Promise<unknown> | void;
  /**
   * Runs once a successful submit has finished and the form is still
   * mounted. Reset the form here, not in `onSubmit`: react-hook-form marks
   * the form submitted after `onSubmit` returns, which would undo the reset
   * and validate every keystroke.
   */
  onAfterSubmitSuccess?: () => void;
  /** Sentry area for failures that did not come from a tRPC request. */
  area: string;
  /** Plain-language copy for failures that carry no readable message. */
  fallbackError: string;
  /** Maps request input paths that differ from form field names. */
  fieldPaths?: ServerFieldPaths<TFieldValues>;
  /** Field that shows a tRPC `CONFLICT`, such as a name that is already taken. */
  conflictField?: FieldPath<TFieldValues>;
  /** Shown next to the submit button for a moment after success. */
  successText?: string;
};

/**
 * Submit handler for a react-hook-form form that keeps all feedback inline:
 * client-side validation through the form's resolver, server validation
 * issues mapped onto the fields that caused them, a readable form-level error
 * for everything else, and a short success confirmation next to the submit
 * button.
 *
 * Toasts stay out of it only when the mutation replaces the default error
 * handler: `useMutation({ onError: (error) => reportTrpcErrorWithoutToast(error, area) })`.
 * A failure that arrives after the form unmounted, such as a dialog closed
 * while saving, falls back to an error toast because nothing inline is left.
 */
export function useFormSubmission<
  TFieldValues extends FieldValues,
  TContext,
  TTransformedValues,
>(
  form: UseFormReturn<TFieldValues, TContext, TTransformedValues>,
  {
    onSubmit,
    onAfterSubmitSuccess,
    area,
    fallbackError,
    fieldPaths,
    conflictField,
    successText = "Saved",
  }: UseFormSubmissionOptions<TFieldValues, TTransformedValues>,
) {
  const [failure, setFailure] = useState<{
    formError: string | null;
    summary: string;
  } | null>(null);
  const [isShowingSuccess, setIsShowingSuccess] = useState(false);
  const successTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isMountedRef = useRef(false);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      if (successTimeoutRef.current) clearTimeout(successTimeoutRef.current);
    };
  }, []);

  const hideSuccess = () => {
    if (successTimeoutRef.current) clearTimeout(successTimeoutRef.current);
    successTimeoutRef.current = null;
    setIsShowingSuccess(false);
  };

  const showSuccess = () => {
    setIsShowingSuccess(true);
    successTimeoutRef.current = setTimeout(() => {
      successTimeoutRef.current = null;
      setIsShowingSuccess(false);
    }, SUCCESS_TEXT_DURATION_MS);
  };

  const isField = (name: string): name is FieldPath<TFieldValues> =>
    has(form.getValues(), name);

  const showErrors = (error: unknown) => {
    const { fieldErrors, formError, summary } = getFormErrors(error, {
      fallback: fallbackError,
      isField,
      fieldPaths,
      conflictField,
    });
    fieldErrors.forEach(({ name, message }, index) =>
      form.setError(
        name,
        { type: "manual", message },
        { shouldFocus: index === 0 },
      ),
    );
    setFailure({ formError, summary });
  };

  /** Resolves to whether the submit succeeded. */
  const submitValidValues = async (values: TTransformedValues) => {
    try {
      await onSubmit(values);
    } catch (error) {
      // tRPC failures are reported by the mutation's onError.
      if (!getValidationIssues(error) && !(error instanceof TRPCClientError)) {
        reportNonTrpcError(error, area);
      }
      if (isMountedRef.current) {
        showErrors(error);
      } else {
        trpcErrorToast(
          error,
          resolveToastOperation(error, undefined, "mutation.execute"),
        );
      }
      return false;
    }
    if (isMountedRef.current) showSuccess();
    return true;
  };

  // Clears the last outcome before client validation, so a resubmit that
  // fails the resolver does not keep showing an earlier server error.
  const handleSubmit = async (event?: BaseSyntheticEvent) => {
    hideSuccess();
    setFailure(null);
    let hasSucceeded = false;
    await form.handleSubmit(async (values) => {
      hasSucceeded = await submitValidValues(values);
    })(event);
    if (hasSucceeded && isMountedRef.current) onAfterSubmitSuccess?.();
  };

  return {
    handleSubmit,
    isSubmitting: form.formState.isSubmitting,
    /** Problems from the last submit that no field shows. */
    formError: failure?.formError ?? null,
    /** Every problem from the last submit, for a surface that covers the form such as a confirmation dialog. */
    errorSummary: failure?.summary ?? null,
    /** Feedback for the design-system `Form` submit action: the form-level error, else a brief confirmation. */
    submitFeedback: getSubmitFeedback(failure?.formError ?? null, {
      isShowingSuccess,
      successText,
    }),
  };
}

/**
 * An error for a client-side check inside `onSubmit`: throwing it shows
 * `message` on the field at `path` and keeps the submit from counting as a
 * success.
 */
export function createFieldError(path: string, message: string) {
  return new ZodRealError([{ code: "custom", path: path.split("."), message }]);
}

function getSubmitFeedback(
  formError: string | null,
  success: { isShowingSuccess: boolean; successText: string },
): FormSubmitFeedback | null {
  if (formError) return { variant: "error", text: formError };
  if (success.isShowingSuccess) {
    return { variant: "success", text: success.successText };
  }
  return null;
}
