import {
  type ColumnDefinition,
  type SingleValueOption,
} from "@langfuse/shared";
import { type ViewVersion, type views } from "@langfuse/shared/query";
import { type z } from "zod";
import {
  createFieldRegistry,
  EVENTS_FIELD_REGISTRY,
  type FieldOverlay,
  fieldRegistryFromColumns,
  withFieldOptions,
} from "@/src/features/search-bar/lib/fields";
import { type ObservedOptions } from "@/src/features/search-bar/lib/observed-options";
import { viewLowersNumericMetadata } from "@/src/features/dashboard/lib/dashboardUiTableToViewMapping";

/** A column that Tracing also has takes Tracing's field, so one token means the same on both bars. */
function widgetFieldOverlay(
  column: ColumnDefinition,
  view: z.infer<typeof views>,
): FieldOverlay {
  const tracing = EVENTS_FIELD_REGISTRY.fields.find(
    (field) => field.id === column.id,
  );
  // A bare `name` is the name of what the data source counts.
  const ownNameColumn = view === "traces" ? "traceName" : "scoreName";
  return {
    ...tracing,
    // Plain string columns have no options to match exactly.
    syncMode: column.type === "string" ? undefined : tracing?.syncMode,
    aliases: [
      ...(tracing?.aliases ?? []),
      ...(column.aliases ?? []),
      ...(column.id === ownNameColumn ? ["name"] : []),
    ],
  };
}

export function widgetFilterRegistry(
  columns: ColumnDefinition[],
  view: z.infer<typeof views>,
  version: ViewVersion,
) {
  let searchPlaceholder = "Filter… e.g. scoreName:quality, metadata.region:eu";
  if (view === "billable-units") {
    searchPlaceholder = "Filter… e.g. environment:production, unitType:…";
  } else if (view === "observations") {
    searchPlaceholder = "Filter… e.g. level:ERROR, userId:…";
  } else if (view === "traces") {
    searchPlaceholder = "Filter… e.g. traceName:checkout, metadata.region:eu";
  }
  let registry = fieldRegistryFromColumns(columns, {
    id: view === "observations" || view === "traces" ? view : "scores",
    allowFreeText: false,
    metadata: columns.some((column) => column.id === "metadata"),
    scores: false,
    traceScores: false,
    recentSearches: false,
    searchPlaceholder,
    fields: Object.fromEntries(
      columns.map((column) => [column.id, widgetFieldOverlay(column, view)]),
    ),
  });
  for (const column of columns) {
    const options = columnOptions(column);
    if (options.some((option) => option.displayValue !== undefined)) {
      registry = withFieldOptions(registry, column.id, options);
    }
  }
  return createFieldRegistry({
    ...registry,
    numericMetadata: viewLowersNumericMetadata(view, version),
  });
}

export function widgetFilterObservedOptions(
  columns: ColumnDefinition[],
  metadataValues: Record<string, SingleValueOption[]> | undefined,
  contextual: Record<string, unknown> | undefined,
  view: z.infer<typeof views>,
): ObservedOptions {
  const observed: ObservedOptions = {};
  for (const column of columns) {
    if ("options" in column && Array.isArray(column.options)) {
      observed[column.id] = columnOptions(column).map(({ value, count }) => ({
        value,
        count,
      }));
    }
    if (column.type === "stringObject") {
      observed[column.id] = (column.keyOptions ?? []).map((value) => ({
        value,
      }));
    }
  }
  for (const column of columns) {
    const options =
      contextual?.[column.id === "observationName" ? "name" : column.id];
    if (Array.isArray(options)) {
      observed[column.id] = options.flatMap((option: unknown) => {
        if (typeof option === "string") return [{ value: option }];
        if (
          typeof option !== "object" ||
          option === null ||
          !("value" in option) ||
          typeof option.value !== "string"
        )
          return [];
        return [
          {
            value: option.value,
            count:
              "count" in option && typeof option.count === "number"
                ? option.count
                : undefined,
          },
        ];
      });
    }
  }
  for (const [key, options] of Object.entries(metadataValues ?? {})) {
    observed[`metadata.${key}`] = options.map(({ value, count }) => ({
      value,
      count,
    }));
  }
  // Facet frequencies come from observations, not score or trace populations.
  return view === "observations"
    ? observed
    : Object.fromEntries(
        Object.entries(observed).map(([field, options]) => [
          field,
          options.map(({ value }) => ({ value })),
        ]),
      );
}

function columnOptions(column: ColumnDefinition): SingleValueOption[] {
  return "options" in column && column.options
    ? column.options.filter(
        (option): option is SingleValueOption => "value" in option,
      )
    : [];
}
