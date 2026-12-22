import { useEffect } from "react";
import { type UseFormReturn } from "react-hook-form";

interface UseUniqueNameValidationProps {
  currentName?: string;
  allNames: { value: string }[];
  form: UseFormReturn<any>;
  errorMessage: string;
  whitelistedName?: string;
  enabled?: boolean;
}

export const useUniqueNameValidation = ({
  currentName,
  allNames,
  form,
  errorMessage,
  whitelistedName,
  enabled = true,
}: UseUniqueNameValidationProps) => {
  useEffect(() => {
    if (!enabled) {
      return;
    }

    if (!currentName) {
      form.clearErrors("name");
      return;
    }

    const isNewName = !allNames.map((name) => name.value).includes(currentName);
    const isWhitelistedName = whitelistedName === currentName;

    if (!isNewName && !isWhitelistedName) {
      form.setError("name", {
        message: errorMessage,
      });
    } else {
      form.clearErrors("name");
    }
  }, [currentName, allNames, enabled, form, errorMessage, whitelistedName]);
};
