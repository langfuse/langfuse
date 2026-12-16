import { type ChangeEvent } from "react";
import {
  Lock,
  LockOpen,
  Minus,
  Plus,
  RotateCcw,
  Trash2,
} from "@langfuse/icons";

import { TextActionButton } from "@/src/components/TextActionButton/TextActionButton";
import { Badge } from "@/src/components/design-system/Badge/Badge";
import { Button } from "@/src/components/design-system/Button/Button";
import { FormError } from "@/src/components/design-system/FormError/FormError";
import { IconButton } from "@/src/components/design-system/IconButton/IconButton";
import { Tabs } from "@/src/components/design-system/Tabs/Tabs";
import { Input } from "@/src/components/design-system/fields/Input/Input";
import { PasswordInput } from "@/src/components/design-system/fields/PasswordInput/PasswordInput";
import { SelectInput } from "@/src/components/design-system/fields/SelectInput/SelectInput";
import {
  GATEWAY_VIRTUAL_MODEL_MAX_HEADERS,
  GATEWAY_VIRTUAL_MODEL_MAX_PARAMS,
  GATEWAY_VIRTUAL_MODEL_MAX_RETRIES,
  GATEWAY_VIRTUAL_MODEL_MAX_TIMEOUT_MS,
} from "@/src/features/ai-gateway/constants/gatewayVirtualModels";
import {
  emptyVirtualModelConfigDraft,
  type VirtualModelBodyRuleDraft,
  type VirtualModelBodyValueType,
  type VirtualModelConfigDraft,
  type VirtualModelHeaderRuleDraft,
  type VirtualModelRuleOp,
} from "@/src/features/ai-gateway/components/GatewayVirtualModelDialogController/components/GatewayVirtualModelFormDialog/fns/emptyVirtualModelConfigDraft";
import type { VirtualModelConfigDraftErrors } from "@/src/features/ai-gateway/components/GatewayVirtualModelDialogController/components/GatewayVirtualModelFormDialog/fns/parseVirtualModelConfigDraft";

type TabKey = "body" | "headers" | "retries";

const RULE_OP_OPTIONS: { value: VirtualModelRuleOp; label: string }[] = [
  { value: "set", label: "Set" },
  { value: "remove", label: "Remove" },
];

const BOOLEAN_OPTIONS: { value: "true" | "false"; label: string }[] = [
  { value: "true", label: "true" },
  { value: "false", label: "false" },
];

const BODY_VALUE_TYPE_OPTIONS: {
  value: VirtualModelBodyValueType;
  label: string;
}[] = [
  { value: "string", label: "String" },
  { value: "number", label: "Number" },
  { value: "boolean", label: "Boolean" },
  { value: "json", label: "JSON" },
];

const BODY_VALUE_PLACEHOLDERS: Record<VirtualModelBodyValueType, string> = {
  string: "medium",
  number: "4096",
  boolean: "true",
  json: '{"effort": "medium"}',
};

const HEADER_NAME_PLACEHOLDERS: Record<VirtualModelRuleOp, string> = {
  set: "x-team",
  remove: "anthropic-beta",
};

export function countVirtualModelConfigOverrides(
  draft: VirtualModelConfigDraft,
): { body: number; headers: number; retries: number; total: number } {
  const body = draft.bodyRules.filter(
    (rule) => rule.key.trim().length > 0,
  ).length;
  const headers = draft.headerRules.filter(
    (rule) => rule.name.trim().length > 0,
  ).length;
  const retries =
    (draft.timeoutSecondsText.trim().length > 0 ? 1 : 0) +
    (draft.retries > 0 ? 1 : 0);
  return { body, headers, retries, total: body + headers + retries };
}

export type VirtualModelConfigEditorProps = {
  draft: VirtualModelConfigDraft;
  errors: VirtualModelConfigDraftErrors;
  hasOverrides: boolean;
  defaultTab?: TabKey;
  onChange: (nextDraft: VirtualModelConfigDraft) => void;
};

export function VirtualModelConfigEditor({
  draft,
  errors,
  hasOverrides,
  defaultTab = "body",
  onChange,
}: VirtualModelConfigEditorProps) {
  const counts = countVirtualModelConfigOverrides(draft);
  const hasRetriesError = Boolean(errors.timeoutMs || errors.retries);

  const handleReset = () => {
    onChange(emptyVirtualModelConfigDraft());
  };

  const handleBodyRulesChange = (nextRules: VirtualModelBodyRuleDraft[]) => {
    onChange({ ...draft, bodyRules: nextRules });
  };

  const handleHeaderRulesChange = (
    nextRules: VirtualModelHeaderRuleDraft[],
  ) => {
    onChange({ ...draft, headerRules: nextRules });
  };

  return (
    <div className="ph-no-capture border-border bg-background flex flex-col overflow-hidden rounded-lg border">
      <Tabs defaultValue={defaultTab}>
        <div className="border-border flex items-center justify-between gap-2 border-b pr-2 pl-1">
          <div className="min-w-0">
            <Tabs.List
              variant="underline"
              divider="none"
              aria-label="Override sections"
            >
              <Tabs.Trigger value="body">
                <TabLabelWithCount
                  label="Request body"
                  count={counts.body}
                  hasError={Boolean(errors.body)}
                />
              </Tabs.Trigger>
              <Tabs.Trigger value="headers">
                <TabLabelWithCount
                  label="Headers"
                  count={counts.headers}
                  hasError={Boolean(errors.headers)}
                />
              </Tabs.Trigger>
              <Tabs.Trigger value="retries">
                <TabLabelWithCount
                  label="Retries & timeouts"
                  count={counts.retries}
                  hasError={hasRetriesError}
                />
              </Tabs.Trigger>
            </Tabs.List>
          </div>
          <Button
            type="button"
            text="Reset all"
            icon={RotateCcw}
            variant="ghost"
            size="sm"
            disabled={!hasOverrides}
            onClick={handleReset}
          />
        </div>

        <Tabs.Content value="body">
          <BodyRulesSection
            rules={draft.bodyRules}
            error={errors.body}
            onChange={handleBodyRulesChange}
          />
        </Tabs.Content>

        <Tabs.Content value="headers">
          <HeaderRulesSection
            rules={draft.headerRules}
            error={errors.headers}
            onChange={handleHeaderRulesChange}
          />
        </Tabs.Content>

        <Tabs.Content value="retries">
          <RetriesSection draft={draft} errors={errors} onChange={onChange} />
        </Tabs.Content>
      </Tabs>
    </div>
  );
}

function TabLabelWithCount({
  label,
  count,
  hasError,
}: {
  label: string;
  count: number;
  hasError: boolean;
}) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span>{label}</span>
      {count > 0 || hasError ? (
        <Badge
          color={hasError ? "error" : "filled"}
          size="sm"
          text={hasError && count === 0 ? "!" : String(count)}
        />
      ) : null}
    </span>
  );
}

function BodyRulesSection({
  rules,
  error,
  onChange,
}: {
  rules: VirtualModelBodyRuleDraft[];
  error?: string;
  onChange: (nextRules: VirtualModelBodyRuleDraft[]) => void;
}) {
  const canAdd = rules.length < GATEWAY_VIRTUAL_MODEL_MAX_PARAMS;

  const handlePatch = (
    id: string,
    patch: Partial<VirtualModelBodyRuleDraft>,
  ) => {
    onChange(
      rules.map((rule) => (rule.id === id ? { ...rule, ...patch } : rule)),
    );
  };

  const handleDelete = (id: string) => {
    onChange(rules.filter((rule) => rule.id !== id));
  };

  const handleAdd = () => {
    if (!canAdd) return;
    onChange([
      ...rules,
      {
        id: crypto.randomUUID(),
        op: "set",
        key: "",
        valueType: "string",
        value: "",
      },
    ]);
  };

  return (
    <div className="flex flex-col gap-3 p-3.5">
      <p className="text-muted-foreground text-xs leading-5">
        Changes top-level JSON parameters before the request reaches this model.
      </p>

      {rules.length > 0 ? (
        <div className="flex flex-col gap-2">
          <div className="text-muted-foreground grid grid-cols-[6rem_minmax(0,1fr)_minmax(0,1fr)_6.5rem_1.75rem] items-center gap-2 text-xs">
            <span>Action</span>
            <span>Parameter</span>
            <span className="col-span-2">Value</span>
            <span />
          </div>
          {rules.map((rule) => (
            <BodyRuleRow
              key={rule.id}
              rule={rule}
              onPatch={handlePatch}
              onDelete={handleDelete}
            />
          ))}
        </div>
      ) : null}

      {error ? <FormError message={error} /> : null}

      {canAdd ? (
        <div>
          <TextActionButton text="Add parameter" onClick={handleAdd} />
        </div>
      ) : null}
    </div>
  );
}

function BodyRuleRow({
  rule,
  onPatch,
  onDelete,
}: {
  rule: VirtualModelBodyRuleDraft;
  onPatch: (id: string, patch: Partial<VirtualModelBodyRuleDraft>) => void;
  onDelete: (id: string) => void;
}) {
  const handleOpChange = (op: VirtualModelRuleOp) => {
    onPatch(rule.id, { op });
  };

  const handleKeyChange = (event: ChangeEvent<HTMLInputElement>) => {
    onPatch(rule.id, { key: event.target.value });
  };

  const handleValueChange = (event: ChangeEvent<HTMLInputElement>) => {
    onPatch(rule.id, { value: event.target.value });
  };

  const handleBooleanChange = (nextValue: "true" | "false") => {
    onPatch(rule.id, { value: nextValue });
  };

  const handleValueTypeChange = (nextType: VirtualModelBodyValueType) => {
    if (nextType === "boolean") {
      onPatch(rule.id, {
        valueType: nextType,
        value: rule.value === "false" ? "false" : "true",
      });
      return;
    }
    onPatch(rule.id, { valueType: nextType });
  };

  const handleRemove = () => {
    onDelete(rule.id);
  };

  const booleanValue: "true" | "false" =
    rule.value === "false" ? "false" : "true";

  return (
    <div className="grid grid-cols-[6rem_minmax(0,1fr)_minmax(0,1fr)_6.5rem_1.75rem] items-center gap-2">
      <SelectInput<VirtualModelRuleOp>
        aria-label="Body action"
        value={rule.op}
        options={RULE_OP_OPTIONS}
        placeholder="Action"
        emptyMessage="No actions"
        noCapture
        onValueChange={handleOpChange}
      />

      <div className="min-w-0 [&_input]:font-mono">
        <Input
          aria-label="Parameter name"
          placeholder="max_tokens"
          value={rule.key}
          noCapture
          onChange={handleKeyChange}
        />
      </div>

      {rule.op === "set" ? (
        <>
          <div className="min-w-0 [&_input]:font-mono">
            {rule.valueType === "boolean" ? (
              <SelectInput<"true" | "false">
                aria-label="Boolean parameter value"
                value={booleanValue}
                options={BOOLEAN_OPTIONS}
                placeholder="true"
                emptyMessage="No values"
                noCapture
                onValueChange={handleBooleanChange}
              />
            ) : (
              <Input
                aria-label={`${rule.valueType} parameter value`}
                inputMode={rule.valueType === "number" ? "decimal" : undefined}
                placeholder={BODY_VALUE_PLACEHOLDERS[rule.valueType]}
                value={rule.value}
                noCapture
                onChange={handleValueChange}
              />
            )}
          </div>
          <SelectInput<VirtualModelBodyValueType>
            aria-label="Value type"
            value={rule.valueType}
            options={BODY_VALUE_TYPE_OPTIONS}
            placeholder="Type"
            emptyMessage="No types"
            noCapture
            onValueChange={handleValueTypeChange}
          />
        </>
      ) : (
        <div className="col-span-2" />
      )}

      <IconButton
        type="button"
        icon={Trash2}
        label="Delete parameter rule"
        variant="ghost"
        size="sm"
        onClick={handleRemove}
      />
    </div>
  );
}

function HeaderRulesSection({
  rules,
  error,
  onChange,
}: {
  rules: VirtualModelHeaderRuleDraft[];
  error?: string;
  onChange: (nextRules: VirtualModelHeaderRuleDraft[]) => void;
}) {
  const canAdd = rules.length < GATEWAY_VIRTUAL_MODEL_MAX_HEADERS;

  const handlePatch = (
    id: string,
    patch: Partial<VirtualModelHeaderRuleDraft>,
  ) => {
    onChange(
      rules.map((rule) => (rule.id === id ? { ...rule, ...patch } : rule)),
    );
  };

  const handleDelete = (id: string) => {
    onChange(rules.filter((rule) => rule.id !== id));
  };

  const handleAdd = () => {
    if (!canAdd) return;
    onChange([
      ...rules,
      {
        id: crypto.randomUUID(),
        op: "set",
        name: "",
        value: "",
        secret: false,
        hasStoredSecret: false,
      },
    ]);
  };

  return (
    <div className="flex flex-col gap-3 p-3.5">
      <p className="text-muted-foreground text-xs leading-5">
        Sent with requests to this model only, on top of the gateway defaults.
      </p>

      {rules.length > 0 ? (
        <div className="flex flex-col gap-2">
          <div className="text-muted-foreground grid grid-cols-[6rem_minmax(0,1fr)_minmax(0,1fr)_5.5rem_1.75rem] items-center gap-2 text-xs">
            <span>Action</span>
            <span>Header</span>
            <span className="col-span-2">Value</span>
            <span />
          </div>
          {rules.map((rule) => (
            <HeaderRuleRow
              key={rule.id}
              rule={rule}
              onPatch={handlePatch}
              onDelete={handleDelete}
            />
          ))}
        </div>
      ) : null}

      {error ? <FormError message={error} /> : null}

      {canAdd ? (
        <div>
          <TextActionButton text="Add header" onClick={handleAdd} />
        </div>
      ) : null}

      <p className="text-muted-foreground text-xs leading-5">
        Secret values are stored encrypted and can&apos;t be viewed again after
        saving.
      </p>
    </div>
  );
}

function headerValuePlaceholder(rule: VirtualModelHeaderRuleDraft): string {
  if (!rule.secret) return "value";
  if (rule.hasStoredSecret) return "Stored encrypted — leave blank to keep";
  return "Secret value";
}

function HeaderRuleRow({
  rule,
  onPatch,
  onDelete,
}: {
  rule: VirtualModelHeaderRuleDraft;
  onPatch: (id: string, patch: Partial<VirtualModelHeaderRuleDraft>) => void;
  onDelete: (id: string) => void;
}) {
  const handleOpChange = (op: VirtualModelRuleOp) => {
    onPatch(rule.id, { op });
  };

  const handleNameChange = (event: ChangeEvent<HTMLInputElement>) => {
    onPatch(rule.id, { name: event.target.value, hasStoredSecret: false });
  };

  const handleValueChange = (event: ChangeEvent<HTMLInputElement>) => {
    onPatch(rule.id, { value: event.target.value });
  };

  const handleToggleSecret = () => {
    if (rule.secret) {
      onPatch(rule.id, {
        secret: false,
        hasStoredSecret: false,
        value: rule.hasStoredSecret ? "" : rule.value,
      });
    } else {
      onPatch(rule.id, { secret: true, hasStoredSecret: false });
    }
  };

  const handleRemove = () => {
    onDelete(rule.id);
  };

  return (
    <div className="grid grid-cols-[6rem_minmax(0,1fr)_minmax(0,1fr)_5.5rem_1.75rem] items-center gap-2">
      <SelectInput<VirtualModelRuleOp>
        aria-label="Header action"
        value={rule.op}
        options={RULE_OP_OPTIONS}
        placeholder="Action"
        emptyMessage="No actions"
        noCapture
        onValueChange={handleOpChange}
      />

      <div className="min-w-0 [&_input]:font-mono">
        <Input
          aria-label="Header name"
          placeholder={HEADER_NAME_PLACEHOLDERS[rule.op]}
          value={rule.name}
          noCapture
          onChange={handleNameChange}
        />
      </div>

      {rule.op === "set" ? (
        <>
          <div className="min-w-0 [&_input]:font-mono">
            {rule.secret ? (
              <PasswordInput
                aria-label="Header value"
                placeholder={headerValuePlaceholder(rule)}
                value={rule.value}
                onChange={handleValueChange}
              />
            ) : (
              <Input
                aria-label="Header value"
                placeholder={headerValuePlaceholder(rule)}
                value={rule.value}
                noCapture
                onChange={handleValueChange}
              />
            )}
          </div>
          <Button
            type="button"
            text="Secret"
            icon={rule.secret ? Lock : LockOpen}
            variant={rule.secret ? "secondary" : "ghost"}
            size="default"
            aria-pressed={rule.secret}
            onClick={handleToggleSecret}
          />
        </>
      ) : (
        <div className="col-span-2" />
      )}

      <IconButton
        type="button"
        icon={Trash2}
        label="Delete header rule"
        variant="ghost"
        size="sm"
        onClick={handleRemove}
      />
    </div>
  );
}

function RetriesSection({
  draft,
  errors,
  onChange,
}: {
  draft: VirtualModelConfigDraft;
  errors: VirtualModelConfigDraftErrors;
  onChange: (nextDraft: VirtualModelConfigDraft) => void;
}) {
  const handleTimeoutChange = (event: ChangeEvent<HTMLInputElement>) => {
    onChange({
      ...draft,
      timeoutSecondsText: event.target.value.replace(/[^0-9]/g, ""),
    });
  };

  const handleDecrementRetries = () => {
    onChange({ ...draft, retries: Math.max(0, draft.retries - 1) });
  };

  const handleIncrementRetries = () => {
    onChange({
      ...draft,
      retries: Math.min(GATEWAY_VIRTUAL_MODEL_MAX_RETRIES, draft.retries + 1),
    });
  };

  const maxTimeoutSeconds = GATEWAY_VIRTUAL_MODEL_MAX_TIMEOUT_MS / 1000;

  return (
    <div className="flex flex-col gap-3 p-3.5">
      <p className="text-muted-foreground text-xs leading-5">
        Bounds request wait time (clamped to the gateway limit) and retries
        transient errors (408, 429, 5xx, timeouts) before falling back.
      </p>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="flex flex-col gap-1">
          <span className="text-muted-foreground text-xs">
            Request timeout (s)
          </span>
          <Input
            aria-label="Request timeout in seconds"
            inputMode="numeric"
            placeholder={`Default (max ${maxTimeoutSeconds} s)`}
            value={draft.timeoutSecondsText}
            error={Boolean(errors.timeoutMs)}
            onChange={handleTimeoutChange}
          />
          {errors.timeoutMs ? <FormError message={errors.timeoutMs} /> : null}
        </div>

        <div className="flex flex-col gap-1">
          <span className="text-muted-foreground text-xs">
            Same-target retries
          </span>
          <div className="flex h-8 items-center gap-1">
            <IconButton
              type="button"
              icon={Minus}
              label="Fewer retries"
              variant="outline"
              size="sm"
              disabled={draft.retries <= 0}
              onClick={handleDecrementRetries}
            />
            <span className="w-7 text-center font-mono text-sm tabular-nums">
              {draft.retries}
            </span>
            <IconButton
              type="button"
              icon={Plus}
              label="More retries"
              variant="outline"
              size="sm"
              disabled={draft.retries >= GATEWAY_VIRTUAL_MODEL_MAX_RETRIES}
              onClick={handleIncrementRetries}
            />
          </div>
          {errors.retries ? <FormError message={errors.retries} /> : null}
        </div>
      </div>
    </div>
  );
}
