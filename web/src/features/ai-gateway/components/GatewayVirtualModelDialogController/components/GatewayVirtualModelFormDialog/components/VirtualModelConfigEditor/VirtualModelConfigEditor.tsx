import { type ChangeEvent, useId, useState } from "react";
import { Plus, Trash2 } from "@langfuse/icons";

import { Badge } from "@/src/components/design-system/Badge/Badge";
import { Button } from "@/src/components/design-system/Button/Button";
import { Card } from "@/src/components/design-system/Card/Card";
import { ExpandToggle } from "@/src/components/design-system/ExpandToggle/ExpandToggle";
import { FormError } from "@/src/components/design-system/FormError/FormError";
import { IconButton } from "@/src/components/design-system/IconButton/IconButton";
import { Tabs } from "@/src/components/design-system/Tabs/Tabs";
import { Input } from "@/src/components/design-system/fields/Input/Input";
import { Textarea } from "@/src/components/design-system/fields/Textarea/Textarea";
import {
  GATEWAY_VIRTUAL_MODEL_MAX_HEADERS,
  GATEWAY_VIRTUAL_MODEL_MAX_RETRIES,
  GATEWAY_VIRTUAL_MODEL_MAX_TIMEOUT_MS,
  GATEWAY_VIRTUAL_MODEL_MAX_TTFT_TIMEOUT_MS,
  GATEWAY_VIRTUAL_MODEL_MIN_TIMEOUT_MS,
} from "@/src/features/ai-gateway/constants/gatewayVirtualModels";
import type {
  VirtualModelConfigDraft,
  VirtualModelHeaderDraftRow,
} from "@/src/features/ai-gateway/components/GatewayVirtualModelDialogController/components/GatewayVirtualModelFormDialog/fns/emptyVirtualModelConfigDraft";
import type { VirtualModelConfigDraftErrors } from "@/src/features/ai-gateway/components/GatewayVirtualModelDialogController/components/GatewayVirtualModelFormDialog/fns/parseVirtualModelConfigDraft";

type ConfigTabValue = "parameters" | "reliability" | "headers";

export type VirtualModelConfigEditorProps = {
  title: string;
  description: string;
  draft: VirtualModelConfigDraft;
  errors: VirtualModelConfigDraftErrors;
  configuredCount: number;
  defaultExpanded?: boolean;
  onChange: (nextDraft: VirtualModelConfigDraft) => void;
};

export function VirtualModelConfigEditor({
  title,
  description,
  draft,
  errors,
  configuredCount,
  defaultExpanded = false,
  onChange,
}: VirtualModelConfigEditorProps) {
  const controlsId = useId();
  const [isExpanded, setIsExpanded] = useState(defaultExpanded);
  const [activeTab, setActiveTab] = useState<ConfigTabValue>("parameters");

  const hasParamsError = Boolean(
    errors.defaultParams || errors.overrideParams || errors.dropParams,
  );
  const hasReliabilityError = Boolean(
    errors.timeoutMs ||
    errors.ttftTimeoutMs ||
    errors.retries ||
    errors.fallbackStatusCodes,
  );
  const hasHeadersError = Boolean(
    errors.setHeaders || errors.removeHeaders || errors.forwardHeaders,
  );
  const hasAnyError = hasParamsError || hasReliabilityError || hasHeadersError;

  const handleTabChange = (value: string) => {
    if (
      value === "parameters" ||
      value === "reliability" ||
      value === "headers"
    ) {
      setActiveTab(value);
    }
  };

  const handleFieldChange = (
    field: Exclude<keyof VirtualModelConfigDraft, "setHeaders">,
    value: string,
  ) => {
    onChange({ ...draft, [field]: value });
  };

  const handleSetHeadersChange = (nextRows: VirtualModelHeaderDraftRow[]) => {
    onChange({ ...draft, setHeaders: nextRows });
  };

  return (
    <Card>
      <div className="flex flex-col gap-2 p-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <ExpandToggle
              expanded={isExpanded}
              onExpandedChange={setIsExpanded}
              label={title}
              expandedLabel={title}
              variant="icon"
              iconPosition="left"
              size="sm"
              emphasis="strong"
              controls={controlsId}
            />
            {configuredCount > 0 ? (
              <Badge color="filled" size="sm" text={`${configuredCount} set`} />
            ) : null}
            {hasAnyError ? (
              <Badge color="error" size="sm" text="Invalid" />
            ) : null}
          </div>
        </div>

        {isExpanded ? (
          <div id={controlsId} className="flex flex-col gap-3 pt-1">
            <p className="text-muted-foreground text-xs">{description}</p>

            <Tabs value={activeTab} onValueChange={handleTabChange}>
              <Tabs.List variant="inset" size="sm">
                <Tabs.Trigger
                  value="parameters"
                  label={hasParamsError ? "Parameters *" : "Parameters"}
                />
                <Tabs.Trigger
                  value="reliability"
                  label={
                    hasReliabilityError
                      ? "Timeouts & retries *"
                      : "Timeouts & retries"
                  }
                />
                <Tabs.Trigger
                  value="headers"
                  label={hasHeadersError ? "Headers *" : "Headers"}
                />
              </Tabs.List>

              <Tabs.Content value="parameters">
                <ParametersTabPanel
                  draft={draft}
                  errors={errors}
                  onFieldChange={handleFieldChange}
                />
              </Tabs.Content>

              <Tabs.Content value="reliability">
                <ReliabilityTabPanel
                  draft={draft}
                  errors={errors}
                  onFieldChange={handleFieldChange}
                />
              </Tabs.Content>

              <Tabs.Content value="headers">
                <HeadersTabPanel
                  draft={draft}
                  errors={errors}
                  onFieldChange={handleFieldChange}
                  onSetHeadersChange={handleSetHeadersChange}
                />
              </Tabs.Content>
            </Tabs>
          </div>
        ) : null}
      </div>
    </Card>
  );
}

type FieldChangeHandler = (
  field: Exclude<keyof VirtualModelConfigDraft, "setHeaders">,
  value: string,
) => void;

function ParametersTabPanel({
  draft,
  errors,
  onFieldChange,
}: {
  draft: VirtualModelConfigDraft;
  errors: VirtualModelConfigDraftErrors;
  onFieldChange: FieldChangeHandler;
}) {
  const handleDefaultParamsChange = (
    event: ChangeEvent<HTMLTextAreaElement>,
  ) => {
    onFieldChange("defaultParamsText", event.target.value);
  };

  const handleOverrideParamsChange = (
    event: ChangeEvent<HTMLTextAreaElement>,
  ) => {
    onFieldChange("overrideParamsText", event.target.value);
  };

  const handleDropParamsChange = (event: ChangeEvent<HTMLInputElement>) => {
    onFieldChange("dropParamsText", event.target.value);
  };

  return (
    <div className="flex flex-col gap-3 pt-3">
      <div className="flex flex-col gap-1">
        <span className="text-foreground text-xs font-bold">
          Default parameters (JSON)
        </span>
        <span className="text-muted-foreground text-xs">
          Applied when omitted by the caller. Reserved keys (model, stream) are
          blocked.
        </span>
        <Textarea
          aria-label="Default parameters JSON"
          placeholder='{"max_tokens": 4096}'
          value={draft.defaultParamsText}
          onChange={handleDefaultParamsChange}
        />
        {errors.defaultParams ? (
          <FormError message={errors.defaultParams} />
        ) : null}
      </div>

      <div className="flex flex-col gap-1">
        <span className="text-foreground text-xs font-bold">
          Override parameters (JSON)
        </span>
        <span className="text-muted-foreground text-xs">
          Always replaces caller values. Nested JSON objects merge cleanly.
        </span>
        <Textarea
          aria-label="Override parameters JSON"
          placeholder='{"temperature": 0, "output_config": {"effort": "medium"}}'
          value={draft.overrideParamsText}
          onChange={handleOverrideParamsChange}
        />
        {errors.overrideParams ? (
          <FormError message={errors.overrideParams} />
        ) : null}
      </div>

      <div className="flex flex-col gap-1">
        <span className="text-foreground text-xs font-bold">
          Drop parameters
        </span>
        <span className="text-muted-foreground text-xs">
          Comma-separated fields or nested paths to remove after defaults and
          overrides.
        </span>
        <Input
          aria-label="Drop parameters"
          placeholder="thinking, output_config, tools[*].function.strict"
          value={draft.dropParamsText}
          error={Boolean(errors.dropParams)}
          onChange={handleDropParamsChange}
        />
        {errors.dropParams ? <FormError message={errors.dropParams} /> : null}
      </div>
    </div>
  );
}

function ReliabilityTabPanel({
  draft,
  errors,
  onFieldChange,
}: {
  draft: VirtualModelConfigDraft;
  errors: VirtualModelConfigDraftErrors;
  onFieldChange: FieldChangeHandler;
}) {
  const handleTimeoutChange = (event: ChangeEvent<HTMLInputElement>) => {
    onFieldChange("timeoutMsText", event.target.value);
  };

  const handleTtftTimeoutChange = (event: ChangeEvent<HTMLInputElement>) => {
    onFieldChange("ttftTimeoutMsText", event.target.value);
  };

  const handleRetriesChange = (event: ChangeEvent<HTMLInputElement>) => {
    onFieldChange("retriesText", event.target.value);
  };

  const handleFallbackStatusCodesChange = (
    event: ChangeEvent<HTMLInputElement>,
  ) => {
    onFieldChange("fallbackStatusCodesText", event.target.value);
  };

  return (
    <div className="flex flex-col gap-3 pt-3">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="flex flex-col gap-1">
          <span className="text-foreground text-xs font-bold">
            Request timeout (ms)
          </span>
          <Input
            type="number"
            inputMode="numeric"
            min={GATEWAY_VIRTUAL_MODEL_MIN_TIMEOUT_MS}
            max={GATEWAY_VIRTUAL_MODEL_MAX_TIMEOUT_MS}
            aria-label="Request timeout in milliseconds"
            placeholder="Default"
            value={draft.timeoutMsText}
            error={Boolean(errors.timeoutMs)}
            onChange={handleTimeoutChange}
          />
          {errors.timeoutMs ? <FormError message={errors.timeoutMs} /> : null}
        </div>

        <div className="flex flex-col gap-1">
          <span className="text-foreground text-xs font-bold">
            First-token timeout (ms)
          </span>
          <Input
            type="number"
            inputMode="numeric"
            min={GATEWAY_VIRTUAL_MODEL_MIN_TIMEOUT_MS}
            max={GATEWAY_VIRTUAL_MODEL_MAX_TTFT_TIMEOUT_MS}
            aria-label="First-token timeout in milliseconds"
            placeholder="None"
            value={draft.ttftTimeoutMsText}
            error={Boolean(errors.ttftTimeoutMs)}
            onChange={handleTtftTimeoutChange}
          />
          {errors.ttftTimeoutMs ? (
            <FormError message={errors.ttftTimeoutMs} />
          ) : null}
        </div>

        <div className="flex flex-col gap-1">
          <span className="text-foreground text-xs font-bold">
            Same-target retries
          </span>
          <Input
            type="number"
            inputMode="numeric"
            min={0}
            max={GATEWAY_VIRTUAL_MODEL_MAX_RETRIES}
            aria-label="Same-target retries"
            placeholder="0"
            value={draft.retriesText}
            error={Boolean(errors.retries)}
            onChange={handleRetriesChange}
          />
          {errors.retries ? <FormError message={errors.retries} /> : null}
        </div>
      </div>

      <p className="text-muted-foreground text-xs">
        First-token timeout applies to streaming requests only and is skipped on
        the final fallback attempt. Retries use exponential backoff and honor
        Retry-After up to 5s.
      </p>

      <div className="flex flex-col gap-1">
        <span className="text-foreground text-xs font-bold">
          Fallback status codes
        </span>
        <span className="text-muted-foreground text-xs">
          Comma-separated HTTP status codes (400–599) that trigger retry or
          fallback. Leave blank for defaults (401, 402, 403, 408, 429, 5xx).
        </span>
        <Input
          aria-label="Fallback status codes"
          placeholder="408, 429, 500, 502, 503, 529"
          value={draft.fallbackStatusCodesText}
          error={Boolean(errors.fallbackStatusCodes)}
          onChange={handleFallbackStatusCodesChange}
        />
        {errors.fallbackStatusCodes ? (
          <FormError message={errors.fallbackStatusCodes} />
        ) : null}
      </div>
    </div>
  );
}

function HeadersTabPanel({
  draft,
  errors,
  onFieldChange,
  onSetHeadersChange,
}: {
  draft: VirtualModelConfigDraft;
  errors: VirtualModelConfigDraftErrors;
  onFieldChange: FieldChangeHandler;
  onSetHeadersChange: (nextRows: VirtualModelHeaderDraftRow[]) => void;
}) {
  const canAddHeader =
    draft.setHeaders.length < GATEWAY_VIRTUAL_MODEL_MAX_HEADERS;

  const handleAddHeader = () => {
    if (!canAddHeader) return;
    onSetHeadersChange([
      ...draft.setHeaders,
      { id: crypto.randomUUID(), name: "", value: "" },
    ]);
  };

  const handleUpdateHeader = (
    id: string,
    field: "name" | "value",
    value: string,
  ) => {
    onSetHeadersChange(
      draft.setHeaders.map((row) =>
        row.id === id ? { ...row, [field]: value } : row,
      ),
    );
  };

  const handleRemoveHeaderRow = (id: string) => {
    onSetHeadersChange(draft.setHeaders.filter((row) => row.id !== id));
  };

  const handleRemoveHeadersTextChange = (
    event: ChangeEvent<HTMLInputElement>,
  ) => {
    onFieldChange("removeHeadersText", event.target.value);
  };

  const handleForwardHeadersTextChange = (
    event: ChangeEvent<HTMLInputElement>,
  ) => {
    onFieldChange("forwardHeadersText", event.target.value);
  };

  return (
    <div className="flex flex-col gap-3 pt-3">
      <p className="text-muted-foreground text-xs">
        Non-secret headers only (stored in virtual model config). Auth headers,
        credentials, framing headers, and Langfuse control headers are blocked.
      </p>

      <div className="flex flex-col gap-2">
        <span className="text-foreground text-xs font-bold">Set headers</span>
        {draft.setHeaders.map((row) => (
          <HeaderOverrideRow
            key={row.id}
            row={row}
            onUpdate={handleUpdateHeader}
            onRemove={handleRemoveHeaderRow}
          />
        ))}
        {canAddHeader ? (
          <div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              icon={Plus}
              text="Add header"
              onClick={handleAddHeader}
            />
          </div>
        ) : null}
        {errors.setHeaders ? <FormError message={errors.setHeaders} /> : null}
      </div>

      <div className="flex flex-col gap-1">
        <span className="text-foreground text-xs font-bold">
          Remove headers
        </span>
        <span className="text-muted-foreground text-xs">
          Comma-separated headers to strip before signing and sending upstream.
        </span>
        <Input
          aria-label="Remove headers"
          placeholder="anthropic-beta"
          value={draft.removeHeadersText}
          error={Boolean(errors.removeHeaders)}
          onChange={handleRemoveHeadersTextChange}
        />
        {errors.removeHeaders ? (
          <FormError message={errors.removeHeaders} />
        ) : null}
      </div>

      <div className="flex flex-col gap-1">
        <span className="text-foreground text-xs font-bold">
          Forward caller headers
        </span>
        <span className="text-muted-foreground text-xs">
          Comma-separated allowlist of additional caller headers to forward
          upstream.
        </span>
        <Input
          aria-label="Forward caller headers"
          placeholder="x-tenant-id, x-correlation-id"
          value={draft.forwardHeadersText}
          error={Boolean(errors.forwardHeaders)}
          onChange={handleForwardHeadersTextChange}
        />
        {errors.forwardHeaders ? (
          <FormError message={errors.forwardHeaders} />
        ) : null}
      </div>
    </div>
  );
}

function HeaderOverrideRow({
  row,
  onUpdate,
  onRemove,
}: {
  row: VirtualModelHeaderDraftRow;
  onUpdate: (id: string, field: "name" | "value", value: string) => void;
  onRemove: (id: string) => void;
}) {
  const handleNameChange = (event: ChangeEvent<HTMLInputElement>) => {
    onUpdate(row.id, "name", event.target.value);
  };

  const handleValueChange = (event: ChangeEvent<HTMLInputElement>) => {
    onUpdate(row.id, "value", event.target.value);
  };

  const handleRemove = () => {
    onRemove(row.id);
  };

  return (
    <div className="flex items-center gap-2">
      <div className="min-w-0 flex-1">
        <Input
          aria-label="Header name"
          placeholder="anthropic-beta"
          value={row.name}
          onChange={handleNameChange}
        />
      </div>
      <div className="min-w-0 flex-1">
        <Input
          aria-label="Header value"
          placeholder="context-1m-2025-08-07"
          value={row.value}
          onChange={handleValueChange}
        />
      </div>
      <IconButton
        type="button"
        icon={Trash2}
        label="Remove header"
        variant="plain"
        size="sm"
        onClick={handleRemove}
      />
    </div>
  );
}
