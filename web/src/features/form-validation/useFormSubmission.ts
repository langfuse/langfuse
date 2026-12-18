import has from "lodash/has";
import { TRPCClientError } from "@trpc/client";
import { useEffect, useRef, useState } from "react";
import {
  type FieldPath,
  type FieldValues,
  type UseFormReturn,
} from "react-hook-form";

import {
  getFormErrors,
  type ServerFieldPaths,
} from "@/src/features/form-validation/getFormErrors";
import { getValidationIssues } from "@/src/features/form-validation/validationIssues";
import { reportNonTrpcError } from "@/src/utils/api";

const SUCCESS_TEXT_DURATION_MS = 2_000;

type UseFormSubmissionOptions<
  TFieldValues extends FieldValues,
  TTransformedValues,
> = {
  /**
   * Runs after client-side validation passes. Throw (or let a mutation
   * reject) to report failure: validation issues land on fields, anything
   * else becomes the form-level error.
   */
  onSubmit: (values: TTransformedValues) => Promise<unknown> | void;
  /** Sentry area for failures that did not come from a tRPC request. */
  area: string;
  /** Plain-language copy for failures that carry no readable message. */
  fallbackError: string;
  /** Maps request input paths that differ from form field names. */
  fieldPaths?: ServerFieldPaths<TFieldValues>;
  /** Shown on the submit button for a moment after success. */
  successText?: string;
};

/**
 * Submit handler for a react-hook-form form that keeps all feedback inline:
 * client-side validation through the form's resolver, server validation
 * issues mapped onto the fields that caused them, a readable form-level error
 * for everything else, and a short success confirmation for the submit
 * button.
 *
 * Toasts stay out of it only when the mutation replaces the default error
 * handler: `useMutation({ onError: (error) => reportTrpcErrorWithoutToast(error, area) })`.
 */
export function useFormSubmission<
  TFieldValues extends FieldValues,
  TContext,
  TTransformedValues,
>(
  form: UseFormReturn<TFieldValues, TContext, TTransformedValues>,
  {
    onSubmit,
    area,
    fallbackError,
    fieldPaths,
    successText = "Saved",
  }: UseFormSubmissionOptions<TFieldValues, TTransformedValues>,
) {
  const [formError, setFormError] = useState<string | null>(null);
  const [isShowingSuccess, setIsShowingSuccess] = useState(false);
  const successTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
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

  // `getFieldState` reads live form state; `formState` is the last render's.
  const hasFieldErrors = () =>
    ["root", ...Object.keys(form.getValues())].some(
      (name) => form.getFieldState(name as FieldPath<TFieldValues>).invalid,
    );

  const showErrors = (error: unknown) => {
    const { fieldErrors, formError: nextFormError } = getFormErrors(error, {
      fallback: fallbackError,
      isField,
      fieldPaths,
    });
    fieldErrors.forEach(({ name, message }, index) =>
      form.setError(
        name,
        { type: "server", message },
        { shouldFocus: index === 0 },
      ),
    );
    setFormError(nextFormError);
  };

  const handleSubmit = form.handleSubmit(async (values) => {
    hideSuccess();
    setFormError(null);
    try {
      await onSubmit(values);
    } catch (error) {
      // tRPC failures are reported by the mutation's onError.
      if (!getValidationIssues(error) && !(error instanceof TRPCClientError)) {
        reportNonTrpcError(error, area);
      }
      showErrors(error);
      return;
    }
    if (!hasFieldErrors()) showSuccess();
  });

  return {
    handleSubmit,
    isSubmitting: form.formState.isSubmitting,
    formError,
    successText: isShowingSuccess ? successText : undefined,
  };
}
