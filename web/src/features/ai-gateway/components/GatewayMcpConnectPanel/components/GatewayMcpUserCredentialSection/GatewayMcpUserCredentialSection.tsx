import { useState, type ChangeEvent, type SyntheticEvent } from "react";
import { KeyRound, Trash2 } from "@langfuse/icons";

import { Badge } from "@/src/components/design-system/Badge/Badge";
import { Banner } from "@/src/components/design-system/Banner/Banner";
import { Button } from "@/src/components/design-system/Button/Button";
import { PasswordInput } from "@/src/components/design-system/fields/PasswordInput/PasswordInput";
import { getGatewayMcpAuthHeaderValueError } from "@/src/features/ai-gateway/fns/gatewayMcpAuth/getGatewayMcpAuthHeaderValueError";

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
  const [apiKey, setApiKey] = useState("");
  const [isReplacing, setIsReplacing] = useState(false);
  const [validationError, setValidationError] = useState<string | null>(null);

  const showForm = !hasCredential || isReplacing;
  const isBusy = isSaving || isDeleting;
  const displayError = validationError ?? errorMessage;

  const handleInputChange = (event: ChangeEvent<HTMLInputElement>) => {
    setApiKey(event.target.value);
    if (validationError) setValidationError(null);
  };

  const handleSubmit = async (event: SyntheticEvent<HTMLFormElement>) => {
    event.preventDefault();
    const error = getGatewayMcpAuthHeaderValueError(apiKey);
    if (error) {
      setValidationError(error);
      return;
    }
    try {
      await onSave(apiKey.trim());
      setApiKey("");
      setIsReplacing(false);
      setValidationError(null);
    } catch {
      // Mutation error state is surfaced through `errorMessage`.
    }
  };

  const handleStartReplace = () => {
    setIsReplacing(true);
    setValidationError(null);
  };

  const handleCancelReplace = () => {
    setIsReplacing(false);
    setApiKey("");
    setValidationError(null);
  };

  const handleRemove = async () => {
    setValidationError(null);
    try {
      await onDelete();
      setIsReplacing(false);
      setApiKey("");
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
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <div className="ph-no-capture min-w-0 flex-1">
              <PasswordInput
                aria-label="Your API key"
                autoComplete="new-password"
                placeholder="Enter your API key"
                value={apiKey}
                onChange={handleInputChange}
                disabled={isBusy}
                error={Boolean(validationError)}
              />
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <Button
                type="submit"
                size="sm"
                text={hasCredential ? "Update key" : "Save API key"}
                loading={isSaving}
                disabled={isDeleting || apiKey.trim().length === 0}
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

      {displayError ? <Banner variant="error">{displayError}</Banner> : null}
    </div>
  );
}
