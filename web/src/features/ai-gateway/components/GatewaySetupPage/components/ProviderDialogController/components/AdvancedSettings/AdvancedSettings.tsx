import { useState, type ChangeEvent } from "react";
import { PlusIcon, TrashIcon } from "@langfuse/icons";

import { BaseUrlPicker } from "@/src/components/BaseUrlPicker/BaseUrlPicker";
import { Button } from "@/src/components/design-system/Button/Button";
import { ExpandToggle } from "@/src/components/design-system/ExpandToggle/ExpandToggle";
import { IconButton } from "@/src/components/design-system/IconButton/IconButton";
import { Input } from "@/src/components/design-system/fields/Input/Input";
import {
  OPENAI_DATA_RESIDENCY_HINT,
  openAiBaseUrlPresets,
} from "@/src/constants/openAiBaseUrlPresets";
import {
  FIREWORKS_DATA_RESIDENCY_HINT,
  fireworksBaseUrlPresets,
} from "@/src/features/ai-gateway/constants/fireworksBaseUrlPresets";
import { FieldHeader } from "@/src/features/ai-gateway/components/GatewaySetupPage/components/ProviderDialogController/components/FieldHeader";
import type { GatewayCustomEndpointProvider } from "@/src/features/ai-gateway/types/gatewayProvider";
import type { BaseUrlPreset } from "@/src/types/baseUrlPreset";

export type ExtraHeaderRow = { id: string; key: string; value: string };

const baseUrlPresets: Partial<
  Record<GatewayCustomEndpointProvider, BaseUrlPreset[]>
> = {
  OPENAI: openAiBaseUrlPresets,
  FIREWORKS: fireworksBaseUrlPresets,
};

const baseUrlHints: Record<GatewayCustomEndpointProvider, string> = {
  OPENAI: OPENAI_DATA_RESIDENCY_HINT,
  ANTHROPIC:
    "Anthropic default: https://api.anthropic.com (excluding /v1/messages)",
  OPENROUTER: "OpenRouter default: https://openrouter.ai/api/v1",
  FIREWORKS: FIREWORKS_DATA_RESIDENCY_HINT,
};

export function AdvancedSettings({
  provider,
  baseURL,
  baseURLError,
  headers,
  storedHeaderKeys,
  isEditing,
  onBaseURLChange,
  onHeadersChange,
}: {
  provider: GatewayCustomEndpointProvider;
  baseURL: string;
  baseURLError: string | null;
  headers: ExtraHeaderRow[];
  /** Names whose values are stored; their rows may stay blank to keep the value. */
  storedHeaderKeys: string[];
  isEditing: boolean;
  onBaseURLChange: (baseURL: string) => void;
  onHeadersChange: (headers: ExtraHeaderRow[]) => void;
}) {
  const [isExpanded, setIsExpanded] = useState(false);
  const presets = baseUrlPresets[provider];
  const [shownBaseURLError, setShownBaseURLError] = useState<string | null>(
    null,
  );
  // A new error opens the section once. Open state stays with the user, so
  // fixing the URL never collapses it and closing it always works.
  if (baseURLError !== shownBaseURLError) {
    setShownBaseURLError(baseURLError);
    if (baseURLError) setIsExpanded(true);
  }

  const handleBaseURLChange = (event: ChangeEvent<HTMLInputElement>) => {
    onBaseURLChange(event.target.value);
  };

  return (
    <div className="space-y-6">
      <ExpandToggle
        expanded={isExpanded}
        onExpandedChange={setIsExpanded}
        label="Show advanced settings"
        expandedLabel="Hide advanced settings"
        variant="icon"
        iconPosition="right"
        size="sm"
        controls="gateway-advanced-settings"
      />
      {isExpanded ? (
        <div id="gateway-advanced-settings" className="space-y-6 border-t pt-6">
          <div className="ph-no-capture">
            <FieldHeader
              label="API Base URL"
              htmlFor="gateway-base-url"
              description={
                <>
                  {presets ? null : "Leave blank to use the default base URL. "}
                  {isEditing ? "Changing it requires a new secret key. " : null}
                  {baseUrlHints[provider]}
                </>
              }
            />
            <div className="space-y-1">
              {presets ? (
                <BaseUrlPicker
                  key={provider}
                  id="gateway-base-url"
                  presets={presets}
                  value={baseURL}
                  aria-invalid={Boolean(baseURLError)}
                  aria-describedby={
                    baseURLError ? "gateway-base-url-error" : undefined
                  }
                  error={Boolean(baseURLError)}
                  onChange={onBaseURLChange}
                />
              ) : (
                <Input
                  id="gateway-base-url"
                  placeholder="default"
                  value={baseURL}
                  aria-invalid={Boolean(baseURLError)}
                  aria-describedby={
                    baseURLError ? "gateway-base-url-error" : undefined
                  }
                  error={Boolean(baseURLError)}
                  onChange={handleBaseURLChange}
                />
              )}
              {baseURLError ? (
                <p
                  id="gateway-base-url-error"
                  role="alert"
                  className="text-destructive text-sm"
                >
                  {baseURLError}
                </p>
              ) : null}
            </div>
          </div>
          <ExtraHeadersSettings
            headers={headers}
            storedHeaderKeys={storedHeaderKeys}
            onHeadersChange={onHeadersChange}
          />
        </div>
      ) : null}
    </div>
  );
}

function ExtraHeadersSettings({
  headers,
  storedHeaderKeys,
  onHeadersChange,
}: {
  headers: ExtraHeaderRow[];
  storedHeaderKeys: string[];
  onHeadersChange: (headers: ExtraHeaderRow[]) => void;
}) {
  const handleAddHeader = () => {
    onHeadersChange([
      ...headers,
      { id: crypto.randomUUID(), key: "", value: "" },
    ]);
  };

  const handleHeaderChange = (
    id: string,
    field: "key" | "value",
    value: string,
  ) => {
    onHeadersChange(
      headers.map((header) =>
        header.id === id ? { ...header, [field]: value } : header,
      ),
    );
  };

  const handleRemoveHeader = (id: string) => {
    onHeadersChange(headers.filter((header) => header.id !== id));
  };

  return (
    <div
      role="group"
      aria-labelledby="gateway-extra-headers"
      className="ph-no-capture space-y-2"
    >
      <FieldHeader
        label="Extra Headers"
        id="gateway-extra-headers"
        description="Optional HTTP headers sent with every request to the provider. Header values are stored encrypted."
      />
      {headers.map((header) => (
        <ExtraHeaderField
          key={header.id}
          header={header}
          isStored={storedHeaderKeys.includes(header.key)}
          onChange={handleHeaderChange}
          onRemove={handleRemoveHeader}
        />
      ))}
      {/* Offsets the ghost padding so the icon lines up with the inputs. */}
      <div className="-ml-3">
        <Button
          variant="ghost"
          icon={PlusIcon}
          text="Add Header"
          onClick={handleAddHeader}
        />
      </div>
    </div>
  );
}

function ExtraHeaderField({
  header,
  isStored,
  onChange,
  onRemove,
}: {
  header: ExtraHeaderRow;
  isStored: boolean;
  onChange: (id: string, field: "key" | "value", value: string) => void;
  onRemove: (id: string) => void;
}) {
  const handleKeyChange = (event: ChangeEvent<HTMLInputElement>) => {
    onChange(header.id, "key", event.target.value);
  };

  const handleValueChange = (event: ChangeEvent<HTMLInputElement>) => {
    onChange(header.id, "value", event.target.value);
  };

  const handleRemove = () => {
    onRemove(header.id);
  };

  return (
    <div className="flex flex-row gap-2">
      <Input
        aria-label="Header name"
        placeholder="Header name"
        value={header.key}
        onChange={handleKeyChange}
      />
      <Input
        aria-label="Header value"
        type="password"
        autoComplete="new-password"
        placeholder={isStored ? "***" : "Header value"}
        value={header.value}
        onChange={handleValueChange}
      />
      <IconButton
        icon={TrashIcon}
        label="Remove header"
        onClick={handleRemove}
      />
    </div>
  );
}
