import type { ChangeEvent } from "react";

import { FormError } from "@/src/components/design-system/FormError/FormError";
import { Input } from "@/src/components/design-system/fields/Input/Input";
import { SelectInput } from "@/src/components/design-system/fields/SelectInput/SelectInput";
import { Label } from "@/src/components/ui/label";
import {
  apiKeyExpirationOptions,
  type ApiKeyExpirationPreset,
} from "@/src/features/apiKeys/constants/apiKeyExpirationOptions";
import { localDateInputValue } from "@/src/features/apiKeys/fns/localDateInputValue";

type ApiKeyExpirationInputProps = {
  id: string;
  expiryPreset: ApiKeyExpirationPreset;
  customExpiry: string;
  error?: string | null;
  onExpiryPresetChange: (value: ApiKeyExpirationPreset) => void;
  onCustomExpiryChange: (value: string) => void;
};

export function ApiKeyExpirationInput({
  id,
  expiryPreset,
  customExpiry,
  error,
  onExpiryPresetChange,
  onCustomExpiryChange,
}: ApiKeyExpirationInputProps) {
  const handleCustomExpiryChange = (event: ChangeEvent<HTMLInputElement>) => {
    onCustomExpiryChange(event.target.value);
  };
  const errorId = `${id}-error`;
  const hasError = Boolean(error);

  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={id}>Expiration</Label>
      <div className="flex gap-2">
        <SelectInput
          id={id}
          value={expiryPreset}
          options={apiKeyExpirationOptions}
          placeholder="Select expiration"
          error={hasError && expiryPreset !== "custom"}
          aria-invalid={
            hasError && expiryPreset !== "custom" ? true : undefined
          }
          aria-describedby={hasError ? errorId : undefined}
          onValueChange={onExpiryPresetChange}
        />
        {expiryPreset === "custom" ? (
          <Input
            type="date"
            aria-label="Custom expiration date"
            min={localDateInputValue(new Date())}
            value={customExpiry}
            error={hasError}
            aria-invalid={hasError ? true : undefined}
            aria-describedby={hasError ? errorId : undefined}
            onChange={handleCustomExpiryChange}
          />
        ) : null}
      </div>
      <FormError id={errorId} message={error} announce />
    </div>
  );
}
