import { type ChangeEvent, type KeyboardEvent, useId, useState } from "react";
import {
  Braces,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Hash,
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
import { Tag } from "@/src/components/design-system/Tag/Tag";
import { Input } from "@/src/components/design-system/fields/Input/Input";
import { SelectInput } from "@/src/components/design-system/fields/SelectInput/SelectInput";
import {
  GATEWAY_VIRTUAL_MODEL_MAX_FALLBACK_STATUS_CODES,
  GATEWAY_VIRTUAL_MODEL_MAX_HEADERS,
  GATEWAY_VIRTUAL_MODEL_MAX_PARAMS,
  GATEWAY_VIRTUAL_MODEL_MAX_RETRIES,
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
  { value: "default", label: "Set default" },
  { value: "override", label: "Override" },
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
    { value: "forward", label: "Forward" },
  ];

const HEADER_NAME_PLACEHOLDERS: Record<VirtualModelHeaderRuleOp, string> = {
  set: "x-team",
  remove: "anthropic-beta",
  forward: "x-tenant-id",
};

export type VirtualModelConfigEditorProps = {
  draft: VirtualModelConfigDraft;
  errors: VirtualModelConfigDraftErrors;
  hasOverrides: boolean;
  defaultOpenSection?: SectionKey | null;
  onChange: (nextDraft: VirtualModelConfigDraft) => void;
  onCollapse: () => void;
};

export function VirtualModelConfigEditor({
  draft,
  errors,
  hasOverrides,
  defaultOpenSection = "body",
  onChange,
  onCollapse,
}: VirtualModelConfigEditorProps) {
  const [openSection, setOpenSection] = useState<SectionKey | null>(
    defaultOpenSection,
  );

  const hasBodyError = Boolean(errors.body);
  const hasRetriesError = Boolean(
    errors.timeoutMs ||
    errors.ttftTimeoutMs ||
    errors.retries ||
    errors.fallbackStatusCodes,
  );
  const hasHeadersError = Boolean(errors.headers);
  const hasAnyError = hasBodyError || hasRetriesError || hasHeadersError;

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
    <div className="border-input bg-background flex flex-col overflow-hidden rounded-md border">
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
        hasError={hasBodyError}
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
        hint={`Timeouts cannot exceed the gateway's configured limits (default 600 s request / 120 s first-token). First-token timeout applies to streaming and is skipped on the last fallback. Up to ${GATEWAY_VIRTUAL_MODEL_MAX_RETRIES} retries per step with exponential backoff honoring Retry-After up to 5 s.`}
        open={openSection === "retries"}
        hasError={hasRetriesError}
        onClick={handleToggleRetries}
      />
      {openSection === "retries" ? (
        <RetriesSection draft={draft} errors={errors} onChange={onChange} />
      ) : null}

      <div className="bg-border h-px" />
      <SectionHeader
        title="Headers"
        hint="Non-secret headers only. Auth, credential, framing, and Langfuse control headers are blocked."
        open={openSection === "headers"}
        hasError={hasHeadersError}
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
  hasError,
  onClick,
}: {
  title: string;
  hint?: string;
  open: boolean;
  hasError: boolean;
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
        {hasError ? (
          <span aria-hidden className="bg-destructive size-1.5 rounded-full" />
        ) : null}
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
        op: "override",
        path: "",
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

  const handlePathChange = (event: ChangeEvent<HTMLInputElement>) => {
    onPatch(rule.id, { path: event.target.value });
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
      icon: booleanValue === "true" ? Check : undefined,
      onClick: () => handleBooleanSelect("true"),
    },
    {
      type: "item",
      id: "false",
      title: "false",
      icon: booleanValue === "false" ? Check : undefined,
      onClick: () => handleBooleanSelect("false"),
    },
  ];

  const activeTypeMeta = BODY_VALUE_TYPES[rule.valueType];
  const ActiveTypeIcon = activeTypeMeta.icon;
  const typeMenuItems: DropdownMenuItemDefinition[] = BODY_VALUE_TYPE_ORDER.map(
    (typeKey) => {
      const meta = BODY_VALUE_TYPES[typeKey];
      return {
        type: "entity",
        id: typeKey,
        title: meta.label,
        icon: meta.icon,
        selected: rule.valueType === typeKey,
        onClick: () => handleValueTypeChange(typeKey),
      };
    },
  );

  return (
    <div className="flex items-center gap-2">
      <div className="w-32 shrink-0">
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
          aria-label="Parameter path"
          prefix={{ label: "$.", appearance: "segmented" }}
          placeholder="output_config.effort"
          value={rule.path}
          onChange={handlePathChange}
        />
      </div>
      {rule.op !== "remove" ? (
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
              onChange={handleValueChange}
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

function RetriesSection({
  draft,
  errors,
  onChange,
}: {
  draft: VirtualModelConfigDraft;
  errors: VirtualModelConfigDraftErrors;
  onChange: (nextDraft: VirtualModelConfigDraft) => void;
}) {
  const codesInputId = useId();
  const [codeDraft, setCodeDraft] = useState("");

  const handleTimeoutChange = (event: ChangeEvent<HTMLInputElement>) => {
    onChange({
      ...draft,
      timeoutMsText: event.target.value.replace(/[^0-9]/g, ""),
    });
  };

  const handleTtftChange = (event: ChangeEvent<HTMLInputElement>) => {
    onChange({
      ...draft,
      ttftTimeoutMsText: event.target.value.replace(/[^0-9]/g, ""),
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

  const addCodes = (raw: string) => {
    let nextCodes = [...draft.fallbackOn];
    for (const token of raw.split(/[\s,]+/)) {
      if (nextCodes.length >= GATEWAY_VIRTUAL_MODEL_MAX_FALLBACK_STATUS_CODES) {
        break;
      }
      const normalized = token.trim().toLowerCase();
      const valid = /^[45]\d{2}$/.test(normalized) || normalized === "5xx";
      const coveredBy5xx =
        normalized.startsWith("5") &&
        normalized !== "5xx" &&
        nextCodes.includes("5xx");
      if (valid && !nextCodes.includes(normalized) && !coveredBy5xx) {
        nextCodes = [...nextCodes, normalized];
      }
    }
    onChange({ ...draft, fallbackOn: nextCodes });
  };

  const handleCodeDraftChange = (event: ChangeEvent<HTMLInputElement>) => {
    setCodeDraft(
      event.target.value
        .toLowerCase()
        .replace(/[^0-9x, ]/g, "")
        .slice(0, 24),
    );
  };

  const handleCodeKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Backspace" && !codeDraft) {
      onChange({ ...draft, fallbackOn: draft.fallbackOn.slice(0, -1) });
    } else if (event.key === "Enter" || event.key === ",") {
      event.preventDefault();
      addCodes(codeDraft);
      setCodeDraft("");
    }
  };

  const handleCodeBlur = () => {
    if (!codeDraft.trim()) return;
    addCodes(codeDraft);
    setCodeDraft("");
  };

  const handleRemoveCode = (codeToRemove: string) => {
    onChange({
      ...draft,
      fallbackOn: draft.fallbackOn.filter((code) => code !== codeToRemove),
    });
  };

  return (
    <div className="flex flex-col gap-3 pt-0.5 pr-3 pb-3 pl-8">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="flex flex-col gap-1">
          <span className="text-muted-foreground text-xs">
            Request timeout (ms)
          </span>
          <Input
            aria-label="Request timeout in ms"
            inputMode="numeric"
            placeholder="Default"
            value={draft.timeoutMsText}
            error={Boolean(errors.timeoutMs)}
            onChange={handleTimeoutChange}
          />
          {errors.timeoutMs ? <FormError message={errors.timeoutMs} /> : null}
        </div>

        <div className="flex flex-col gap-1">
          <span className="text-muted-foreground text-xs">
            First token within (ms)
          </span>
          <Input
            aria-label="First-token timeout in ms"
            inputMode="numeric"
            placeholder="None"
            value={draft.ttftTimeoutMsText}
            error={Boolean(errors.ttftTimeoutMs)}
            onChange={handleTtftChange}
          />
          {errors.ttftTimeoutMs ? (
            <FormError message={errors.ttftTimeoutMs} />
          ) : null}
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

      <div className="flex flex-col gap-1.5">
        <label className="text-muted-foreground text-xs" htmlFor={codesInputId}>
          Retry or fall back on
        </label>
        <label
          htmlFor={codesInputId}
          className="border-input bg-background focus-within:border-ring focus-within:ring-ring flex min-h-8 cursor-text flex-wrap items-center gap-1.5 rounded-md border px-1.5 py-1 focus-within:ring-1"
        >
          {draft.fallbackOn.map((code) => (
            <StatusCodeTag key={code} code={code} onRemove={handleRemoveCode} />
          ))}
          <input
            id={codesInputId}
            className="text-foreground placeholder:text-muted-foreground h-5 min-w-16 flex-1 border-0 bg-transparent px-0.5 font-mono text-sm outline-none placeholder:font-sans"
            value={codeDraft}
            onChange={handleCodeDraftChange}
            onKeyDown={handleCodeKeyDown}
            onBlur={handleCodeBlur}
            placeholder={
              draft.fallbackOn.length > 0
                ? "Add code"
                : "Type a code like 429 or 5xx, then Enter"
            }
            aria-label="Add a status code, press Enter"
            autoComplete="off"
          />
        </label>
        {errors.fallbackStatusCodes ? (
          <FormError message={errors.fallbackStatusCodes} />
        ) : null}
      </div>
    </div>
  );
}

function StatusCodeTag({
  code,
  onRemove,
}: {
  code: string;
  onRemove: (code: string) => void;
}) {
  const handleRemove = () => {
    onRemove(code);
  };

  return <Tag text={code} remove={{ onRemove: handleRemove }} />;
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
      { id: crypto.randomUUID(), op: "set", name: "", value: "" },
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
    </div>
  );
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
    onPatch(rule.id, { name: event.target.value });
  };

  const handleValueChange = (event: ChangeEvent<HTMLInputElement>) => {
    onPatch(rule.id, { value: event.target.value });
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
        <div className="min-w-0 flex-1">
          <Input
            aria-label="Header value"
            placeholder="value"
            value={rule.value}
            onChange={handleValueChange}
          />
        </div>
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
