import { type ChangeEvent } from "react";
import { clsx } from "clsx";
import {
  Braces,
  Check,
  ChevronUp,
  Hash,
  Lock,
  LockOpen,
  Minus,
  Plus,
  RotateCcw,
  ToggleLeft,
  Trash2,
  Type,
  type IconComponent,
} from "@langfuse/icons";

import { Accordion } from "@/src/components/design-system/Accordion/Accordion";
import { Badge } from "@/src/components/design-system/Badge/Badge";
import { Button } from "@/src/components/design-system/Button/Button";
import {
  DropdownMenu,
  type DropdownMenuItemDefinition,
} from "@/src/components/design-system/DropdownMenu/DropdownMenu";
import { FormError } from "@/src/components/design-system/FormError/FormError";
import { IconButton } from "@/src/components/design-system/IconButton/IconButton";
import { InfoHint } from "@/src/components/design-system/InfoHint/InfoHint";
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

type SectionKey = "body" | "retries" | "headers";

const RULE_OP_OPTIONS: { value: VirtualModelRuleOp; label: string }[] = [
  { value: "set", label: "Set" },
  { value: "remove", label: "Remove" },
];

const BOOLEAN_OPTIONS: { value: "true" | "false"; label: string }[] = [
  { value: "true", label: "true" },
  { value: "false", label: "false" },
];

const BODY_VALUE_TYPES: Record<
  VirtualModelBodyValueType,
  { label: string; icon: IconComponent; placeholder: string }
> = {
  string: { label: "String", icon: Type, placeholder: "medium" },
  number: { label: "Number", icon: Hash, placeholder: "4096" },
  boolean: { label: "Boolean", icon: ToggleLeft, placeholder: "true" },
  json: {
    label: "JSON",
    icon: Braces,
    placeholder: '{"effort": "medium"}',
  },
};

const BODY_VALUE_TYPE_ORDER: readonly VirtualModelBodyValueType[] = [
  "string",
  "number",
  "boolean",
  "json",
];

const HEADER_NAME_PLACEHOLDERS: Record<VirtualModelRuleOp, string> = {
  set: "x-team",
  remove: "anthropic-beta",
};

export type VirtualModelConfigEditorProps = {
  draft: VirtualModelConfigDraft;
  errors: VirtualModelConfigDraftErrors;
  hasOverrides: boolean;
  attached?: boolean;
  defaultOpenSection?: SectionKey | null;
  onChange: (nextDraft: VirtualModelConfigDraft) => void;
  onCollapse: () => void;
};

export function VirtualModelConfigEditor({
  draft,
  errors,
  hasOverrides,
  attached = false,
  defaultOpenSection = "body",
  onChange,
  onCollapse,
}: VirtualModelConfigEditorProps) {
  const hasAnyError = Boolean(
    errors.body || errors.timeoutMs || errors.retries || errors.headers,
  );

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
    <div
      className={clsx(
        "ph-no-capture border-input bg-background flex flex-col overflow-hidden border",
        attached ? "rounded-b-md border-t-0" : "rounded-md",
      )}
    >
      <div className="border-border flex items-center gap-1 border-b py-1 pr-1 pl-3">
        <span className="text-muted-foreground flex-1 text-xs">
          Overrides for this model only
        </span>
        {hasAnyError ? <Badge color="error" size="sm" text="Invalid" /> : null}
        {hasOverrides ? (
          <Button
            type="button"
            text="Reset"
            icon={RotateCcw}
            variant="ghost"
            size="sm"
            onClick={handleReset}
          />
        ) : null}
        <IconButton
          type="button"
          icon={ChevronUp}
          label="Collapse overrides"
          variant="ghost"
          size="sm"
          onClick={onCollapse}
        />
      </div>

      <div className="px-3">
        <Accordion
          type="single"
          collapsible
          defaultValue={defaultOpenSection ?? undefined}
        >
          <Accordion.Item value="body">
            <Accordion.Trigger size="sm">Request body</Accordion.Trigger>
            <Accordion.Content>
              <BodyRulesSection
                rules={draft.bodyRules}
                error={errors.body}
                onChange={handleBodyRulesChange}
              />
            </Accordion.Content>
          </Accordion.Item>

          <Accordion.Item value="retries">
            <Accordion.Trigger size="sm">
              <span className="inline-flex items-center gap-1.5">
                <span>Retries &amp; timeouts</span>
                <InfoHint
                  label="Retries & timeouts info"
                  content={`Request timeout cannot exceed the gateway's configured limit (default 600 s). Up to ${GATEWAY_VIRTUAL_MODEL_MAX_RETRIES} same-target retries on transient errors (408, 429, 5xx, timeouts) with exponential backoff honoring Retry-After up to 5 s.`}
                />
              </span>
            </Accordion.Trigger>
            <Accordion.Content>
              <RetriesSection
                draft={draft}
                errors={errors}
                onChange={onChange}
              />
            </Accordion.Content>
          </Accordion.Item>

          <Accordion.Item value="headers">
            <Accordion.Trigger size="sm">
              <span className="inline-flex items-center gap-1.5">
                <span>Headers</span>
                <InfoHint
                  label="Headers info"
                  content="Lock a header to encrypt its value at rest. Auth, credential, framing, and Langfuse control headers are blocked."
                />
              </span>
            </Accordion.Trigger>
            <Accordion.Content>
              <HeaderRulesSection
                rules={draft.headerRules}
                error={errors.headers}
                onChange={handleHeaderRulesChange}
              />
            </Accordion.Content>
          </Accordion.Item>
        </Accordion>
      </div>
    </div>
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
    <div className="flex flex-col gap-2 pt-1 pb-3">
      {rules.map((rule) => (
        <BodyRuleRow
          key={rule.id}
          rule={rule}
          onPatch={handlePatch}
          onDelete={handleDelete}
        />
      ))}
      {error ? <FormError message={error} /> : null}
      {canAdd ? (
        <div className="flex">
          <Button
            type="button"
            text="Add parameter"
            icon={Plus}
            variant="ghost"
            size="sm"
            onClick={handleAdd}
          />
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

  return (
    <div className="flex items-center gap-2">
      <div className="w-28 shrink-0">
        <SelectInput<VirtualModelRuleOp>
          aria-label="Body action"
          value={rule.op}
          options={RULE_OP_OPTIONS}
          placeholder="Action"
          emptyMessage="No actions"
          noCapture
          onValueChange={handleOpChange}
        />
      </div>
      <div className="min-w-0 flex-1">
        <Input
          aria-label="Parameter name"
          placeholder="max_tokens"
          value={rule.key}
          noCapture
          onChange={handleKeyChange}
        />
      </div>
      {rule.op === "set" ? (
        <BodyRuleValueInput
          rule={rule}
          onValueChange={handleValueChange}
          onBooleanChange={handleBooleanChange}
          onValueTypeChange={handleValueTypeChange}
        />
      ) : null}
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

function BodyRuleValueInput({
  rule,
  onValueChange,
  onBooleanChange,
  onValueTypeChange,
}: {
  rule: VirtualModelBodyRuleDraft;
  onValueChange: (event: ChangeEvent<HTMLInputElement>) => void;
  onBooleanChange: (nextValue: "true" | "false") => void;
  onValueTypeChange: (nextType: VirtualModelBodyValueType) => void;
}) {
  const activeTypeMeta = BODY_VALUE_TYPES[rule.valueType];
  const booleanValue: "true" | "false" =
    rule.value === "false" ? "false" : "true";

  const typeMenuItems: DropdownMenuItemDefinition[] = BODY_VALUE_TYPE_ORDER.map(
    (typeKey) => {
      const meta = BODY_VALUE_TYPES[typeKey];
      return {
        type: "item",
        id: typeKey,
        title: meta.label,
        icon: meta.icon,
        badge:
          rule.valueType === typeKey ? (
            <Check size="sm" aria-label="Selected" />
          ) : undefined,
        onClick: () => onValueTypeChange(typeKey),
      };
    },
  );

  return (
    <div className="flex min-w-0 flex-1 items-center gap-1.5">
      <div className="min-w-0 flex-1">
        {rule.valueType === "boolean" ? (
          <SelectInput<"true" | "false">
            aria-label="Boolean parameter value"
            value={booleanValue}
            options={BOOLEAN_OPTIONS}
            placeholder="true"
            emptyMessage="No values"
            noCapture
            onValueChange={onBooleanChange}
          />
        ) : (
          <Input
            aria-label={`${activeTypeMeta.label} parameter value`}
            inputMode={rule.valueType === "number" ? "decimal" : undefined}
            placeholder={activeTypeMeta.placeholder}
            value={rule.value}
            noCapture
            onChange={onValueChange}
          />
        )}
      </div>
      <DropdownMenu
        ariaLabel="Value type"
        items={typeMenuItems}
        placement="bottom-end"
      >
        {({ getTriggerProps }) => (
          <IconButton
            {...getTriggerProps()}
            type="button"
            icon={activeTypeMeta.icon}
            label={`Value type: ${activeTypeMeta.label}`}
            variant="outline"
            size="md"
          />
        )}
      </DropdownMenu>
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
    <div className="grid grid-cols-1 gap-3 pt-1 pb-3 sm:grid-cols-2">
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
          <span className="w-7 text-center font-mono text-sm">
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
    <div className="flex flex-col gap-2 pt-1 pb-3">
      {rules.map((rule) => (
        <HeaderRuleRow
          key={rule.id}
          rule={rule}
          onPatch={handlePatch}
          onDelete={handleDelete}
        />
      ))}
      {error ? <FormError message={error} /> : null}
      {canAdd ? (
        <div className="flex">
          <Button
            type="button"
            text="Add header"
            icon={Plus}
            variant="ghost"
            size="sm"
            onClick={handleAdd}
          />
        </div>
      ) : null}
      <p className="text-muted-foreground text-xs">
        Lock a header to store its value encrypted; it cannot be read back.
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
    <div className="flex items-center gap-2">
      <div className="w-28 shrink-0">
        <SelectInput<VirtualModelRuleOp>
          aria-label="Header action"
          value={rule.op}
          options={RULE_OP_OPTIONS}
          placeholder="Action"
          emptyMessage="No actions"
          noCapture
          onValueChange={handleOpChange}
        />
      </div>
      <div className="min-w-0 flex-1">
        <Input
          aria-label="Header name"
          placeholder={HEADER_NAME_PLACEHOLDERS[rule.op]}
          value={rule.name}
          noCapture
          onChange={handleNameChange}
        />
      </div>
      {rule.op === "set" ? (
        <HeaderRuleValueInput
          rule={rule}
          onValueChange={handleValueChange}
          onToggleSecret={handleToggleSecret}
        />
      ) : null}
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

function HeaderRuleValueInput({
  rule,
  onValueChange,
  onToggleSecret,
}: {
  rule: VirtualModelHeaderRuleDraft;
  onValueChange: (event: ChangeEvent<HTMLInputElement>) => void;
  onToggleSecret: () => void;
}) {
  return (
    <>
      <div className="min-w-0 flex-1">
        {rule.secret ? (
          <PasswordInput
            aria-label="Header value"
            placeholder={headerValuePlaceholder(rule)}
            value={rule.value}
            onChange={onValueChange}
          />
        ) : (
          <Input
            aria-label="Header value"
            placeholder={headerValuePlaceholder(rule)}
            value={rule.value}
            noCapture
            onChange={onValueChange}
          />
        )}
      </div>
      <IconButton
        type="button"
        icon={rule.secret ? Lock : LockOpen}
        label={
          rule.secret
            ? "Secret: stored encrypted. Click to make plain"
            : "Mark as secret"
        }
        variant={rule.secret ? "subtle" : "ghost"}
        size="sm"
        onClick={onToggleSecret}
      />
    </>
  );
}
