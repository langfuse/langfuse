import { useState } from "react";
import { X } from "@langfuse/icons";
import { IconButton } from "@/src/components/design-system/IconButton/IconButton";
import { InlineButton } from "@/src/components/design-system/InlineButton/InlineButton";
import { InlineErrorState } from "@/src/components/design-system/InlineErrorState/InlineErrorState";
import { CategoricalFilterSelect } from "@/src/features/filters/components/CategoricalFilterSelect";
import type { ManagedEnvironmentPolicyConfig } from "@/src/features/filters/lib/managedEnvironmentPolicy";
import { type ScoreTypeContext } from "../../lib/adapter";
import { SCORE_COLUMNS, type FieldRegistry } from "../../lib/fields";
import { type ObservedOptions } from "../../lib/observed-options";
import { validateQuery } from "../../lib/validate";
import {
  applyTokenFacetAction,
  tokenFacetModel,
  type TokenFacetAction,
  type TokenFacetState,
} from "../../lib/fns/tokenFacet";

export function FilterValuesPopover({
  state,
  registry,
  scoreTypes,
  observed,
  canRequestValues = false,
  managedEnvironmentPolicy,
  erroredColumns,
  retryingColumns,
  onRetryColumn,
  onApply,
  onClose,
}: {
  state: TokenFacetState;
  registry: FieldRegistry;
  scoreTypes: ScoreTypeContext | undefined;
  observed: ObservedOptions | undefined;
  canRequestValues?: boolean;
  managedEnvironmentPolicy?: ManagedEnvironmentPolicyConfig;
  erroredColumns: ReadonlySet<string> | undefined;
  retryingColumns?: ReadonlySet<string>;
  onRetryColumn?: (column: string) => void;
  onApply: (previousQuery: string, nextState: TokenFacetState) => boolean;
  onClose: () => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const ref = registry.resolveField(state.template.key);
  const { optionKey, errorColumn, requestable } = optionSource(
    ref,
    state.template.key,
  );
  const optionValues = observed?.[optionKey] ?? [];
  const displayValueByFilterValue = resolveDisplayValueMap(ref, registry);
  const displayValues = optionValues.map((option) => ({
    value: displayValueByFilterValue?.get(option.value) ?? option.value,
    count: option.count,
  }));
  const available = displayValues.map((option) => option.value);
  const model = tokenFacetModel(
    state,
    available,
    registry,
    managedEnvironmentPolicy,
  );
  const counts = new Map(
    displayValues.map((option) => [option.value, option.count ?? 0]),
  );
  const hasMissingValues = observed?.[optionKey] === undefined;
  const isRetrying =
    hasMissingValues && Boolean(retryingColumns?.has(errorColumn));
  const hasLoadError =
    hasMissingValues &&
    (Boolean(erroredColumns?.has(errorColumn)) || isRetrying);
  const pending =
    canRequestValues && requestable && hasMissingValues && !hasLoadError;
  const apply = (action: TokenFacetAction) => {
    const next = applyTokenFacetAction(
      state,
      available,
      action,
      registry,
      managedEnvironmentPolicy,
    );
    if (next === state) return;
    const validation = validateQuery(next.query, scoreTypes, registry);
    if (!validation.valid) {
      setError(
        validation.diagnostics.find(
          (diagnostic) => diagnostic.severity === "error",
        )?.message ?? "This selection cannot be applied.",
      );
      return;
    }
    if (!onApply(state.query, next)) {
      setError(
        "The query changed. Close and reopen the value picker to continue.",
      );
      return;
    }
    setError(null);
  };

  return (
    <div className="ph-no-capture flex min-h-0 flex-col gap-2">
      <div className="flex items-center justify-between gap-2 px-3">
        <span className="text-sm font-bold">
          {ref?.type === "field"
            ? ref.field.label
            : (state.template.rawKey ?? state.template.key)}
        </span>
        <div className="flex items-center gap-2">
          {state.expression !== null ? (
            <span className="inline-flex text-xs">
              <InlineButton
                text="Clear"
                onClick={() => apply({ kind: "clear" })}
              />
            </span>
          ) : null}
          <IconButton
            icon={X}
            label="Close value picker"
            size="sm"
            onClick={onClose}
          />
        </div>
      </div>
      {hasLoadError ? (
        <div className="px-3">
          {onRetryColumn ? (
            <InlineErrorState
              message="Couldn't load values"
              onRetry={() => onRetryColumn(errorColumn)}
              isRetrying={isRetrying}
            />
          ) : (
            <InlineErrorState message="Couldn't load values" />
          )}
        </div>
      ) : null}
      {!hasLoadError && pending ? (
        <p role="status" className="text-muted-foreground px-3 text-xs">
          Loading values…
        </p>
      ) : null}
      {!(hasLoadError && model.options.length === 0) ? (
        <div className="max-h-[min(420px,55vh)] overflow-y-auto py-1">
          <CategoricalFilterSelect
            compact
            filterKey={state.template.key}
            loading={pending && model.options.length === 0}
            options={model.options}
            counts={counts}
            showCounts={optionValues.some(
              (option) => option.count !== undefined,
            )}
            value={model.value}
            operator={model.operator}
            onChange={(values) => apply({ kind: "selection", values })}
            onOnlyChange={(value) => apply({ kind: "only", value })}
            onOperatorChange={
              model.array
                ? (operator) => apply({ kind: "operator", operator })
                : undefined
            }
          />
        </div>
      ) : null}
      {error ? (
        <p role="alert" className="text-destructive px-3 text-xs">
          {error}
        </p>
      ) : null}
    </div>
  );
}

function optionSource(
  ref: ReturnType<FieldRegistry["resolveField"]>,
  key: string,
) {
  if (ref?.type === "field")
    return {
      optionKey: ref.field.id,
      errorColumn: ref.field.id,
      requestable:
        ref.field.syncMode === "exactOption" ||
        ref.field.syncMode === "arrayOption",
    };
  if (ref?.type === "scores")
    return {
      optionKey: `${SCORE_COLUMNS[ref.level].categorical}.${ref.key}`,
      errorColumn: SCORE_COLUMNS[ref.level].categorical,
      requestable: false,
    };
  if (ref?.type === "keyedOptions")
    return {
      optionKey: `${ref.column}.${ref.key}`,
      errorColumn: `${ref.column}.${ref.key}`,
      requestable: false,
    };
  return { optionKey: key, errorColumn: key, requestable: false };
}

function resolveDisplayValueMap(
  ref: ReturnType<FieldRegistry["resolveField"]>,
  registry: FieldRegistry,
): ReadonlyMap<string, string> | undefined {
  if (ref?.type === "field") return ref.field.displayValueByFilterValue;
  if (ref?.type === "keyedOptions")
    return registry.keyedOptionMaps?.[ref.column]?.[ref.key]
      ?.displayValueByFilterValue;
  return undefined;
}
