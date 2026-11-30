import {
  type ColumnDefinition,
  type SingleValueOption,
} from "@langfuse/shared";
import { type ViewVersion, type views } from "@langfuse/shared/query";
import { type z } from "zod";
import {
  createFieldRegistry,
  fieldRegistryFromColumns,
  withFieldOptions,
} from "@/src/features/search-bar/lib/fields";
import { type ObservedOptions } from "@/src/features/search-bar/lib/observed-options";
import { viewLowersNumericMetadata } from "@/src/features/dashboard/lib/dashboardUiTableToViewMapping";

export function widgetFilterRegistry(
  columns: ColumnDefinition[],
  view: z.infer<typeof views>,
  version: ViewVersion,
) {
  let searchPlaceholder = "Filter… e.g. name:quality, metadata.region:eu";
  if (view === "billable-units") {
    searchPlaceholder = "Filter… e.g. environment:production, unitType:…";
  } else if (view === "observations") {
    searchPlaceholder = "Filter… e.g. level:ERROR, model:…";
  }
  let registry = fieldRegistryFromColumns(columns, {
    id: view === "observations" || view === "traces" ? view : "scores",
    allowFreeText: false,
    metadata: columns.some((column) => column.id === "metadata"),
    scores: false,
    traceScores: false,
    recentSearches: false,
    searchPlaceholder,
    fields: {
      environment: { aliases: ["env"] },
      observationName: { aliases: view === "observations" ? ["name"] : [] },
      traceName: { aliases: view === "traces" ? ["name"] : [] },
      scoreName: { aliases: ["name"] },
      providedModelName: { aliases: ["model"] },
      user: { aliases: ["userId"] },
      session: { aliases: ["sessionId"] },
      level: { aliases: ["status"] },
    },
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
  const optionColumns: Record<string, string> = {
    observationName: "name",
    tags: "traceTags",
    user: "userId",
    session: "sessionId",
  };
  for (const column of columns) {
    const options = contextual?.[optionColumns[column.id] ?? column.id];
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
  const nameColumn =
    columns.find((column) => column.id === "scoreName") ??
    columns.find((column) => column.id === "observationName") ??
    columns.find((column) => column.id === "traceName");
  if (nameColumn) observed.name = observed[nameColumn.id] ?? [];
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
