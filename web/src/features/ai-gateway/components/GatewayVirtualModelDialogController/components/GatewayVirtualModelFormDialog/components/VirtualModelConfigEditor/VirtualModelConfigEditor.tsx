import { type ChangeEvent, useState } from "react";
import {
  Braces,
  Check,
  ChevronDown,
  ChevronRight,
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
  type VirtualModelBodyRuleOp,
  type VirtualModelBodyValueType,
  type VirtualModelConfigDraft,
  type VirtualModelHeaderRuleDraft,
  type VirtualModelHeaderRuleOp,
} from "@/src/features/ai-gateway/components/GatewayVirtualModelDialogController/components/GatewayVirtualModelFormDialog/fns/emptyVirtualModelConfigDraft";
import type { VirtualModelConfigDraftErrors } from "@/src/features/ai-gateway/components/GatewayVirtualModelDialogController/components/GatewayVirtualModelFormDialog/fns/parseVirtualModelConfigDraft";

type SectionKey = "body" | "retries" | "headers";

const BODY_OP_OPTIONS: { value: VirtualModelBodyRuleOp; label: string }[] = [
  { value: "set", label: "Set" },
  { value: "remove", label: "Remove" },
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

const HEADER_OP_OPTIONS: { value: VirtualModelHeaderRuleOp; label: string }[] =
  [
    { value: "set", label: "Set" },
    { value: "remove", label: "Remove" },
  ];

const HEADER_NAME_PLACEHOLDERS: Record<VirtualModelHeaderRuleOp, string> = {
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
  const [openSection, setOpenSection] = useState<SectionKey | null>(
    defaultOpenSection,
  );

  const hasAnyError = Boolean(
    errors.body || errors.timeoutMs || errors.retries || errors.headers,
  );

  const handleReset = () => {
    onChange(emptyVirtualModelConfigDraft());
  };

  const handleToggleBody = () => {
    setOpenSection((current) => (current === "body" ? null : "body"));
  };

  const handleToggleRetries = () => {
    setOpenSection((current) => (current === "retries" ? null : "retries"));
  };

  const handleToggleHeaders = () => {
    setOpenSection((current) => (current === "headers" ? null : "headers"));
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
      className={
        attached
          ? "ph-no-capture border-input bg-background flex flex-col overflow-hidden rounded-b-md border border-t-0"
          : "ph-no-capture border-input bg-background flex flex-col overflow-hidden rounded-md border"
      }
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

      <SectionHeader
        title="Request body"
        open={openSection === "body"}
        onClick={handleToggleBody}
      />
      {openSection === "body" ? (
        <BodyRulesSection
          rules={draft.bodyRules}
          error={errors.body}
          onChange={handleBodyRulesChange}
        />
      ) : null}

      <div className="bg-border h-px" />
      <SectionHeader
        title="Retries & timeouts"
        hint={`Request timeout cannot exceed the gateway's configured limit (default 600 s). Up to ${GATEWAY_VIRTUAL_MODEL_MAX_RETRIES} same-target retries on transient errors (408, 429, 5xx, timeouts) with exponential backoff honoring Retry-After up to 5 s.`}
        open={openSection === "retries"}
        onClick={handleToggleRetries}
      />
      {openSection === "retries" ? (
        <RetriesSection draft={draft} errors={errors} onChange={onChange} />
      ) : null}

      <div className="bg-border h-px" />
      <SectionHeader
        title="Headers"
        hint="Lock a header to encrypt its value at rest. Auth, credential, framing, and Langfuse control headers are blocked."
        open={openSection === "headers"}
        onClick={handleToggleHeaders}
      />
      {openSection === "headers" ? (
        <HeaderRulesSection
          rules={draft.headerRules}
          error={errors.headers}
          onChange={handleHeaderRulesChange}
        />
      ) : null}
    </div>
  );
}

function SectionHeader({
  title,
  hint,
  open,
  onClick,
}: {
  title: string;
  hint?: string;
  open: boolean;
  onClick: () => void;
}) {
  return (
    <div className="hover:bg-accent flex w-full items-center gap-1.5 pr-3">
      <button
        type="button"
        aria-expanded={open}
        onClick={onClick}
        className="text-foreground flex min-w-0 flex-1 cursor-pointer items-center gap-2 border-0 bg-transparent py-2 pr-1 pl-3 text-left"
      >
        <span
          className={
            open
              ? "flex rotate-90 transition-transform"
              : "flex transition-transform"
          }
        >
          <ChevronRight size="sm" color="muted" />
        </span>
        <span className="text-sm font-bold">{title}</span>
      </button>
      {hint ? <InfoHint label={`${title} info`} content={hint} /> : null}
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
    <div className="flex flex-col gap-2 pt-0.5 pr-3 pb-3 pl-8">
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
  const handleOpChange = (op: VirtualModelBodyRuleOp) => {
    onPatch(rule.id, { op });
  };

  const handleKeyChange = (event: ChangeEvent<HTMLInputElement>) => {
    onPatch(rule.id, { key: event.target.value });
  };

  const handleValueChange = (event: ChangeEvent<HTMLInputElement>) => {
    onPatch(rule.id, { value: event.target.value });
  };

  const handleBooleanSelect = (nextValue: "true" | "false") => {
    onPatch(rule.id, { value: nextValue });
  };

  const handleValueTypeChange = (nextType: VirtualModelBodyValueType) => {
    if (nextType === "boolean") {
      const nextBool = rule.value === "false" ? "false" : "true";
      onPatch(rule.id, { valueType: nextType, value: nextBool });
      return;
    }
    onPatch(rule.id, { valueType: nextType });
  };

  const handleRemove = () => {
    onDelete(rule.id);
  };

  const booleanValue: "true" | "false" =
    rule.value === "false" ? "false" : "true";
  const booleanMenuItems: DropdownMenuItemDefinition[] = [
    {
      type: "item",
      id: "true",
      title: "true",
      badge:
        booleanValue === "true" ? (
          <Check size="sm" aria-label="Selected" />
        ) : undefined,
      onClick: () => handleBooleanSelect("true"),
    },
    {
      type: "item",
      id: "false",
      title: "false",
      badge:
        booleanValue === "false" ? (
          <Check size="sm" aria-label="Selected" />
        ) : undefined,
      onClick: () => handleBooleanSelect("false"),
    },
  ];

  const activeTypeMeta = BODY_VALUE_TYPES[rule.valueType];
  const ActiveTypeIcon = activeTypeMeta.icon;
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
        onClick: () => handleValueTypeChange(typeKey),
      };
    },
  );

  return (
    <div className="flex items-center gap-2">
      <div className="w-28 shrink-0">
        <SelectInput<VirtualModelBodyRuleOp>
          aria-label="Body action"
          value={rule.op}
          options={BODY_OP_OPTIONS}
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
          onChange={handleKeyChange}
        />
      </div>
      {rule.op === "set" ? (
        <BodyRuleValueInput
          rule={rule}
          booleanValue={booleanValue}
          booleanMenuItems={booleanMenuItems}
          activeTypeMeta={activeTypeMeta}
          ActiveTypeIcon={ActiveTypeIcon}
          typeMenuItems={typeMenuItems}
          onValueChange={handleValueChange}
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
  booleanValue,
  booleanMenuItems,
  activeTypeMeta,
  ActiveTypeIcon,
  typeMenuItems,
  onValueChange,
}: {
  rule: VirtualModelBodyRuleDraft;
  booleanValue: "true" | "false";
  booleanMenuItems: DropdownMenuItemDefinition[];
  activeTypeMeta: { label: string; icon: IconComponent; placeholder: string };
  ActiveTypeIcon: IconComponent;
  typeMenuItems: DropdownMenuItemDefinition[];
  onValueChange: (event: ChangeEvent<HTMLInputElement>) => void;
}) {
  return (
    <div className="border-input bg-background focus-within:border-foreground/40 focus-within:ring-foreground/10 flex h-8 min-w-0 flex-1 items-stretch overflow-hidden rounded-md border focus-within:ring-3">
      {rule.valueType === "boolean" ? (
        <DropdownMenu
          ariaLabel="Boolean parameter value"
          items={booleanMenuItems}
          placement="bottom-start"
        >
          {({ getTriggerProps }) => (
            <button
              type="button"
              {...getTriggerProps()}
              aria-label={`Boolean parameter value: ${booleanValue}`}
              className="text-foreground hover:bg-accent/50 flex h-full min-w-0 flex-1 cursor-pointer items-center justify-between gap-1 border-0 bg-transparent px-2.5 font-mono text-sm leading-none outline-hidden transition-colors"
            >
              <span>{booleanValue}</span>
              <ChevronDown size="sm" color="muted" aria-hidden />
            </button>
          )}
        </DropdownMenu>
      ) : (
        <input
          type="text"
          inputMode={rule.valueType === "number" ? "decimal" : undefined}
          aria-label={`${activeTypeMeta.label} parameter value`}
          placeholder={activeTypeMeta.placeholder}
          value={rule.value}
          onChange={onValueChange}
          data-1p-ignore
          className="ph-no-capture placeholder:text-muted-foreground text-foreground h-full min-w-0 flex-1 border-0 bg-transparent px-2.5 text-sm outline-hidden"
        />
      )}
      <DropdownMenu
        ariaLabel="Value type"
        items={typeMenuItems}
        placement="bottom-end"
      >
        {({ getTriggerProps }) => (
          <button
            type="button"
            {...getTriggerProps()}
            aria-label={`Value type: ${activeTypeMeta.label}`}
            className="border-input bg-muted/50 text-foreground-secondary hover:bg-accent hover:text-foreground flex shrink-0 cursor-pointer items-center gap-0.5 border-l px-2 outline-hidden transition-colors"
          >
            <ActiveTypeIcon size="sm" aria-hidden />
            <ChevronDown size="sm" color="muted" aria-hidden />
          </button>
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
    <div className="flex flex-col gap-3 pt-0.5 pr-3 pb-3 pl-8">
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
    <div className="flex flex-col gap-2 pt-0.5 pr-3 pb-3 pl-8">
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
  const handleOpChange = (op: VirtualModelHeaderRuleOp) => {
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
        <SelectInput<VirtualModelHeaderRuleOp>
          aria-label="Header action"
          value={rule.op}
          options={HEADER_OP_OPTIONS}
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
          onChange={handleNameChange}
        />
      </div>
      {rule.op === "set" ? (
        <>
          <div className="min-w-0 flex-1">
            <Input
              aria-label="Header value"
              type={rule.secret ? "password" : "text"}
              placeholder={headerValuePlaceholder(rule)}
              value={rule.value}
              onChange={handleValueChange}
            />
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
            onClick={handleToggleSecret}
          />
        </>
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
