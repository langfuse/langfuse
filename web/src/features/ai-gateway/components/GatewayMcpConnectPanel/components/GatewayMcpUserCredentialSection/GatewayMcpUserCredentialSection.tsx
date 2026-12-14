import { useState } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { KeyRound, Trash2 } from "@langfuse/icons";
import { useForm } from "react-hook-form";
import { z } from "zod/v4";

import { Badge } from "@/src/components/design-system/Badge/Badge";
import { Banner } from "@/src/components/design-system/Banner/Banner";
import { Button } from "@/src/components/design-system/Button/Button";
import { FormField } from "@/src/components/design-system/FormField/FormField";
import { PasswordInput } from "@/src/components/design-system/fields/PasswordInput/PasswordInput";
import { GatewayMcpAuthHeaderValueSchema } from "@/src/features/ai-gateway/types/gatewayMcpServer";

const userCredentialFormSchema = z.object({
  apiKey: GatewayMcpAuthHeaderValueSchema,
});

type UserCredentialFormValues = z.infer<typeof userCredentialFormSchema>;

export type GatewayMcpUserCredentialSectionProps = {
  headerPreview: string;
  hasCredential: boolean;
  isSaving: boolean;
  isDeleting: boolean;
  errorMessage: string | null;
  onSave: (apiKey: string) => Promise<void> | void;
  onDelete: () => Promise<void> | void;
};

export function GatewayMcpUserCredentialSection({
  headerPreview,
  hasCredential,
  isSaving,
  isDeleting,
  errorMessage,
  onSave,
  onDelete,
}: GatewayMcpUserCredentialSectionProps) {
  const [isReplacing, setIsReplacing] = useState(false);
  const form = useForm<UserCredentialFormValues>({
    resolver: zodResolver(userCredentialFormSchema),
    defaultValues: { apiKey: "" },
    mode: "onSubmit",
  });

  const watchedApiKey = form.watch("apiKey");
  const showForm = !hasCredential || isReplacing;
  const isBusy = isSaving || isDeleting;

  const handleValidSubmit = async (values: UserCredentialFormValues) => {
    try {
      await onSave(values.apiKey.trim());
      form.reset({ apiKey: "" });
      setIsReplacing(false);
    } catch {
      // Mutation error state is surfaced through `errorMessage`.
    }
  };

  const handleSubmit = form.handleSubmit(handleValidSubmit);

  const handleStartReplace = () => {
    setIsReplacing(true);
    form.clearErrors();
  };

  const handleCancelReplace = () => {
    setIsReplacing(false);
    form.reset({ apiKey: "" });
  };

  const handleRemove = async () => {
    form.clearErrors();
    try {
      await onDelete();
      setIsReplacing(false);
      form.reset({ apiKey: "" });
    } catch {
      // Mutation error state is surfaced through `errorMessage`.
    }
  };

  return (
    <div className="flex flex-col gap-3 pt-1">
      <div className="text-muted-foreground flex flex-wrap items-center gap-1.5 text-xs">
        <span>Sent upstream as:</span>
        <span className="ph-no-capture inline-flex max-w-full min-w-0">
          <Badge color="filled" size="sm" text={headerPreview} />
        </span>
      </div>

      {!showForm ? (
        <div className="flex flex-wrap items-center gap-2">
          <Badge color="success" size="sm" text="Configured" />
          <span className="text-muted-foreground text-xs">
            Stored encrypted for your user account.
          </span>
          <div className="ml-auto flex items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              icon={KeyRound}
              text="Replace key"
              disabled={isBusy}
              onClick={handleStartReplace}
            />
            <Button
              type="button"
              variant="ghost"
              size="sm"
              icon={Trash2}
              text="Remove"
              loading={isDeleting}
              disabled={isSaving}
              onClick={handleRemove}
            />
          </div>
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="flex flex-col gap-2">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-start">
            <div className="min-w-0 flex-1">
              <FormField control={form.control} name="apiKey" label="">
                {({
                  id,
                  inputDescribedById,
                  error,
                  value,
                  onChange,
                  onBlur,
                }) => (
                  <div className="ph-no-capture">
                    <PasswordInput
                      id={id}
                      aria-label="Your API key"
                      aria-describedby={inputDescribedById}
                      aria-invalid={Boolean(error)}
                      autoComplete="new-password"
                      placeholder="Enter your API key"
                      value={value}
                      onChange={(event) => onChange(event.target.value)}
                      onBlur={onBlur}
                      disabled={isBusy}
                      error={Boolean(error)}
                    />
                  </div>
                )}
              </FormField>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <Button
                type="submit"
                size="sm"
                text={hasCredential ? "Update key" : "Save API key"}
                loading={isSaving}
                disabled={isDeleting || watchedApiKey.trim().length === 0}
              />
              {hasCredential ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  text="Cancel"
                  disabled={isBusy}
                  onClick={handleCancelReplace}
                />
              ) : null}
            </div>
          </div>
          <p className="text-muted-foreground text-xs">
            Stored encrypted for your user account and never shown again.
          </p>
        </form>
      )}

      {errorMessage ? <Banner variant="error">{errorMessage}</Banner> : null}
    </div>
  );
}
