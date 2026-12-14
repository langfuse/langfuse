import { zodResolver } from "@hookform/resolvers/zod";
import { Controller, useForm } from "react-hook-form";
import { z } from "zod/v4";

import { Banner } from "@/src/components/design-system/Banner/Banner";
import { Button } from "@/src/components/design-system/Button/Button";
import { FormError } from "@/src/components/design-system/FormError/FormError";
import { Input } from "@/src/components/design-system/fields/Input/Input";
import { PasswordInput } from "@/src/components/design-system/fields/PasswordInput/PasswordInput";
import { GatewayMcpAuthHeaderValueSchema } from "@/src/features/ai-gateway/types/gatewayMcpServer";

const MASKED_CREDENTIAL_BULLETS = "••••••••••••••";

const userCredentialFormSchema = z.object({
  apiKey: GatewayMcpAuthHeaderValueSchema,
});

type UserCredentialFormValues = z.infer<typeof userCredentialFormSchema>;

export type GatewayMcpUserCredentialSectionProps = {
  hasCredential: boolean;
  displaySecretKey: string | null;
  isSaving: boolean;
  isDeleting: boolean;
  errorMessage: string | null;
  onSave: (apiKey: string) => Promise<void> | void;
  onDelete: () => Promise<void> | void;
};

export function GatewayMcpUserCredentialSection({
  hasCredential,
  displaySecretKey,
  isSaving,
  isDeleting,
  errorMessage,
  onSave,
  onDelete,
}: GatewayMcpUserCredentialSectionProps) {
  const form = useForm<UserCredentialFormValues>({
    resolver: zodResolver(userCredentialFormSchema),
    defaultValues: { apiKey: "" },
    mode: "onSubmit",
  });

  const watchedApiKey = form.watch("apiKey");
  const fieldError = form.formState.errors.apiKey?.message ?? null;
  const isBusy = isSaving || isDeleting;

  const handleValidSubmit = async (values: UserCredentialFormValues) => {
    try {
      await onSave(values.apiKey.trim());
      form.reset({ apiKey: "" });
    } catch {
      // Mutation error state is surfaced through `errorMessage`.
    }
  };

  const handleSubmit = form.handleSubmit(handleValidSubmit);

  const handleRevoke = async () => {
    form.clearErrors();
    try {
      await onDelete();
      form.reset({ apiKey: "" });
    } catch {
      // Mutation error state is surfaced through `errorMessage`.
    }
  };

  return (
    <div className="flex max-w-lg flex-col gap-2 pt-1">
      {hasCredential ? (
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <div className="min-w-0 flex-1">
            <Input
              aria-label="Your API key"
              value={formatMaskedCredentialInput(displaySecretKey)}
              readOnly
              disabled
              noCapture
            />
          </div>
          <div className="flex shrink-0 items-center">
            <Button
              type="button"
              variant="outline"
              size="sm"
              text="Revoke"
              loading={isDeleting}
              disabled={isBusy}
              onClick={handleRevoke}
            />
          </div>
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="flex flex-col gap-2">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <Controller
              control={form.control}
              name="apiKey"
              render={({ field, fieldState }) => (
                <div className="ph-no-capture min-w-0 flex-1">
                  <PasswordInput
                    aria-label="Your API key"
                    aria-invalid={Boolean(fieldState.error)}
                    autoComplete="new-password"
                    placeholder="Enter your API key"
                    value={field.value}
                    onChange={(event) => field.onChange(event.target.value)}
                    onBlur={field.onBlur}
                    disabled={isBusy}
                    error={Boolean(fieldState.error)}
                  />
                </div>
              )}
            />
            <div className="flex shrink-0 items-center">
              <Button
                type="submit"
                size="sm"
                text="Save"
                loading={isSaving}
                disabled={isDeleting || watchedApiKey.trim().length === 0}
              />
            </div>
          </div>
          <FormError message={fieldError} />
        </form>
      )}

      {errorMessage ? <Banner variant="error">{errorMessage}</Banner> : null}
    </div>
  );
}

function formatMaskedCredentialInput(displaySecretKey: string | null): string {
  const suffix = displaySecretKey?.replace(/^[·.]+/, "") ?? "";
  return suffix
    ? `${MASKED_CREDENTIAL_BULLETS}${suffix}`
    : MASKED_CREDENTIAL_BULLETS;
}
