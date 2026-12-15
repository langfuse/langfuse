import { zodResolver } from "@hookform/resolvers/zod";
import { ArrowUpRight, Trash } from "@langfuse/icons";
import { Controller, useForm } from "react-hook-form";
import { z } from "zod/v4";

import { Badge } from "@/src/components/design-system/Badge/Badge";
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

type GatewayMcpUserApiKeyCredentialSectionProps = {
  mode: "api_key";
  hasCredential: boolean;
  displaySecretKey: string | null;
  isSaving: boolean;
  isDeleting: boolean;
  errorMessage: string | null;
  onSave: (apiKey: string) => Promise<void> | void;
  onDelete: () => Promise<void> | void;
};

type GatewayMcpUserOAuthCredentialSectionProps = {
  mode: "oauth";
  hasCredential: boolean;
  expiresAt: Date | null;
  authorizeHref: string;
  isDeleting: boolean;
  errorMessage: string | null;
  successMessage?: string | null;
  onDelete: () => Promise<void> | void;
};

export type GatewayMcpUserCredentialSectionProps =
  | GatewayMcpUserApiKeyCredentialSectionProps
  | GatewayMcpUserOAuthCredentialSectionProps;

export function GatewayMcpUserCredentialSection(
  props: GatewayMcpUserCredentialSectionProps,
) {
  if (props.mode === "oauth") {
    const { mode: _oauthMode, ...oauthProps } = props;
    return <UserOAuthCredentialSection {...oauthProps} />;
  }
  const { mode: _apiKeyMode, ...apiKeyProps } = props;
  return <UserApiKeyCredentialSection {...apiKeyProps} />;
}

function UserOAuthCredentialSection({
  hasCredential,
  expiresAt,
  authorizeHref,
  isDeleting,
  errorMessage,
  successMessage,
  onDelete,
}: Omit<GatewayMcpUserOAuthCredentialSectionProps, "mode">) {
  const handleDisconnect = async () => {
    try {
      await onDelete();
    } catch {
      // Mutation error state is surfaced through `errorMessage`.
    }
  };

  const expiryText = formatOAuthExpiry(expiresAt);

  return (
    <div className="flex max-w-lg flex-col gap-2 pt-1">
      {hasCredential ? (
        <div className="flex flex-wrap items-center gap-2">
          <Badge color="success" size="sm" text="Connected" />
          {expiryText ? (
            <span className="text-muted-foreground text-xs">{expiryText}</span>
          ) : null}
          {isDeleting ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              icon={ArrowUpRight}
              text="Reconnect"
              disabled
            />
          ) : (
            <Button
              variant="outline"
              size="sm"
              icon={ArrowUpRight}
              text="Reconnect"
              href={authorizeHref}
            />
          )}
          <Button
            type="button"
            variant="outline"
            size="sm"
            text="Disconnect"
            loading={isDeleting}
            disabled={isDeleting}
            onClick={handleDisconnect}
          />
        </div>
      ) : (
        <div className="flex items-center gap-2">
          <Button
            size="sm"
            icon={ArrowUpRight}
            text="Sign in with OAuth"
            href={authorizeHref}
          />
        </div>
      )}

      {successMessage ? <Banner variant="info">{successMessage}</Banner> : null}
      {errorMessage ? <Banner variant="error">{errorMessage}</Banner> : null}
    </div>
  );
}

function UserApiKeyCredentialSection({
  hasCredential,
  displaySecretKey,
  isSaving,
  isDeleting,
  errorMessage,
  onSave,
  onDelete,
}: Omit<GatewayMcpUserApiKeyCredentialSectionProps, "mode">) {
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
          <Button
            type="button"
            variant="destructive"
            size="sm"
            icon={Trash}
            text="Revoke key"
            loading={isDeleting}
            disabled={isBusy}
            onClick={handleRevoke}
          />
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
            <Button
              type="submit"
              size="sm"
              text="Save"
              loading={isSaving}
              disabled={isDeleting || watchedApiKey.trim().length === 0}
            />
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

function formatOAuthExpiry(expiresAt: Date | null): string | null {
  if (!expiresAt) return null;
  if (Number.isNaN(expiresAt.getTime())) return null;
  return `Token expires ${expiresAt.toLocaleString()}`;
}
