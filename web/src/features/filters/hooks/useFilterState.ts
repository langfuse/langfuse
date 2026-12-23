/* oxlint-disable default-param-last -- baseline before rule enablement */
/* eslint-disable no-nested-ternary */
import {
  type FilterState,
  type TableName,
  observationsTableCols,
  tracesTableCols,
  singleFilter,
  sessionsViewCols,
  promptsTableCols,
  datasetRunsTableCols,
  datasetItemFilterColumns,
  datasetRunItemsTableCols,
  usersTableCols,
  escapePipeInValue,
  splitOnUnescapedPipe,
  unescapePipeInValue,
  normalizeLegacySessionPositionInTraceKey,
  scoresTableCols,
} from "@langfuse/shared";

import {
  useQueryParam,
  encodeDelimitedArray,
  decodeDelimitedArray,
  withDefault,
} from "use-query-params";
import useSessionStorage from "@/src/components/useSessionStorage";
import { evalConfigFilterColumns } from "@/src/server/api/definitions/evalConfigsTable";
import { evalExecutionsFilterCols } from "@/src/server/api/definitions/evalExecutionsTable";
import { experimentsTableCols } from "@/src/features/experiments/components/table/filter-config";
import { experimentItemsTableCols } from "@/src/features/experiments/config/experiment-items-filter-config";
import { usePeekTableState } from "@/src/components/table/peek/contexts/PeekTableStateProvider";
import {
  dashboardFieldLabelAliases,
  dashboardFieldLabels,
} from "@/src/features/dashboard/lib/dashboardFieldLabels";
import { useEffect, useRef, useState } from "react";
import Router from "next/router";
import { useRouter } from "next/compat/router";

const DEBUG_QUERY_STATE = false;

// encode/decode filter state
// The decode has to return null or undefined so that withDefault will use the default value.
// An empty array will be interpreted as existing state and hence the default value will not be used.
const getCommaArrayParam = (table: TableName) => ({
  encode: (filterState: FilterState) =>
    encodeDelimitedArray(
      filterState
        .map((f) => {
          const columnId = getColumnId(table, f.column);

          if (!columnId) {
            return null;
          }

          const stringified = `${columnId};${f.type};${
            f.type === "numberObject" ||
            f.type === "stringObject" ||
            f.type === "booleanObject" ||
            f.type === "categoryOptions" ||
            f.type === "positionInTrace"
              ? encodeURIComponent(f.key ?? "")
              : ""
          };${f.operator};${encodeURIComponent(
            f.type === "datetime"
              ? new Date(f.value).toISOString()
              : f.type === "stringOptions" ||
                  f.type === "arrayOptions" ||
                  f.type === "categoryOptions"
                ? (f.value as string[]).map(escapePipeInValue).join("|")
                : f.type === "positionInTrace"
                  ? f.value === undefined || f.value === null
                    ? ""
                    : f.value
                  : f.value,
          )}`;

          if (DEBUG_QUERY_STATE) console.log("stringified", stringified);
          return stringified;
        })
        .filter((s): s is string => s !== null),
      ",",
    ),

  decode: (arrayStr: string | (string | null)[] | null | undefined) =>
    (decodeDelimitedArray(arrayStr, ",")
      ?.map((f) => {
        if (!f) return null;
        const [column, type, key, operator, value] = f.split(";");

        if (DEBUG_QUERY_STATE)
          console.log("values", [column, type, key, operator, value]);
        const decodedValue =
          value !== undefined ? decodeURIComponent(value) : undefined;
        const normalizedKey =
          type === "positionInTrace"
            ? normalizeLegacySessionPositionInTraceKey(decodeObjectKey(key))
            : decodeObjectKey(key);
        const parsedValue = (() => {
          if (decodedValue === undefined || type === undefined) {
            return undefined;
          }
          if (type === "datetime") {
            return new Date(decodedValue);
          }
          if (type === "number" || type === "numberObject") {
            return Number(decodedValue);
          }
          if (type === "positionInTrace") {
            if (decodedValue === "") {
              return undefined;
            }
            return Number(decodedValue);
          }
          if (type === "arrayOptions" && decodedValue === "") {
            return [];
          }
          if (
            type === "stringOptions" ||
            type === "arrayOptions" ||
            type === "categoryOptions"
          ) {
            return splitOnUnescapedPipe(decodedValue).map(unescapePipeInValue);
          }
          if (type === "boolean" || type === "booleanObject") {
            return decodedValue === "true";
          }
          return decodedValue;
        })();

        if (DEBUG_QUERY_STATE) console.log("parsedValue", parsedValue);
        const parsed = singleFilter.safeParse({
          column: getColumnName(table, column),
          key: normalizedKey !== "" ? normalizedKey : undefined,
          operator,
          value: parsedValue,
          type,
        });
        if (!parsed.success) return null;
        return parsed.data;
      })
      .filter((v) => v !== null) as FilterState | undefined) ?? undefined,
});

// manage state with hook
export const useQueryFilterState = (
  initialState: FilterState = [],
  table: TableName,
  projectId?: string, // Passing projectId is expected as filters might differ across projects. However, we can't call hooks conditionally. There is a case in the prompts table where this will only be used if projectId is defined, but it's not defined in all cases.
) => {
  const peekContext = usePeekTableState();
  const router = useRouter();
  type Edit = {
    filters: FilterState;
    encoded: string | null | undefined;
    path: string;
    settled: boolean;
  };
  const [pendingEdit, setPendingEdit] = useState<Edit>();
  const queuedWrite = useRef<Edit | undefined>(undefined);
  const writing = useRef(false);
  const path = router?.asPath.split(/[?#]/, 1)[0];

  useEffect(() => {
    const reset = () => {
      queuedWrite.current = undefined;
      setPendingEdit(undefined);
    };
    reset();
    window.addEventListener("popstate", reset);
    return () => {
      queuedWrite.current = undefined;
      window.removeEventListener("popstate", reset);
    };
  }, [path, table, projectId]);

  const [sessionFilterState, setSessionFilterState] =
    useSessionStorage<FilterState>(
      !!projectId ? `${table}FilterState-${projectId}` : `${table}FilterState`,
      initialState,
    );
  // Merge initial state with session state if filter elements don't exist
  const mergedInitialState = initialState.reduce(
    (acc, filter) => {
      const exists = sessionFilterState.some((f) => f.column === filter.column);
      if (!exists) {
        acc.push(filter);
      }
      return acc;
    },
    [...sessionFilterState],
  );

  // Update session storage with merged state
  if (mergedInitialState.length !== sessionFilterState.length) {
    setSessionFilterState(mergedInitialState);
  }

  // Note: `use-query-params` library does not automatically update the URL with the default value
  const [filterState, setFilterState] = useQueryParam(
    "filter",
    withDefault(getCommaArrayParam(table), sessionFilterState),
  );
  useEffect(() => {
    // Next can resolve navigation before the query-param reader rerenders.
    if (
      pendingEdit?.settled &&
      pendingEdit.encoded === getCommaArrayParam(table).encode(filterState)
    ) {
      setPendingEdit((current) =>
        current === pendingEdit ? undefined : current,
      );
    }
  }, [filterState, pendingEdit, table]);

  if (peekContext) {
    const setState = (newFilters: FilterState) => {
      peekContext.setTableState({
        ...peekContext.tableState,
        filters: newFilters,
      });
    };
    return [peekContext.tableState.filters, setState] as const;
  }

  const setFilterStateWithSession = (newState: FilterState): void => {
    setSessionFilterState(newState);
    if (!router || path === undefined) {
      setFilterState(newState, table === "dashboard" ? "replaceIn" : "pushIn");
      return;
    }
    if (!router.isReady) return;
    const edit = {
      filters: newState,
      encoded: getCommaArrayParam(table).encode(newState),
      path,
      settled: false,
    };
    setPendingEdit(edit);
    queuedWrite.current = edit;
    if (writing.current) return;
    writing.current = true;

    (async () => {
      try {
        // Compare only after the previous navigation settles: a revert can
        // match the current URL while an older selection is still in flight.
        while (queuedWrite.current) {
          const next = queuedWrite.current;
          queuedWrite.current = undefined;
          let succeeded = false;
          if (Router.asPath.split(/[?#]/, 1)[0] === next.path) {
            succeeded = Router.query.filter === next.encoded;
            if (!succeeded) {
              const query = { ...Router.query };
              if (next.encoded == null) delete query.filter;
              else query.filter = next.encoded;
              const method = table === "dashboard" ? "replace" : "push";
              succeeded = await Router[method](
                {
                  pathname: Router.pathname,
                  query,
                  hash: Router.asPath.split("#")[1],
                },
                undefined,
                { shallow: true, scroll: false },
              ).catch(() => false);
            }
          }
          setPendingEdit((current) => {
            if (current !== next) return current;
            return succeeded ? { ...next, settled: true } : undefined;
          });
        }
      } finally {
        writing.current = false;
      }
    })();
  };

  return [
    pendingEdit?.filters ?? filterState,
    setFilterStateWithSession,
  ] as const;
};

const tableCols = {
  generations: observationsTableCols,
  traces: tracesTableCols,
  sessions: sessionsViewCols,
  scores: scoresTableCols,
  prompts: promptsTableCols,
  users: usersTableCols,
  eval_configs: evalConfigFilterColumns,
  job_executions: evalExecutionsFilterCols,
  dataset_items: datasetItemFilterColumns,
  dataset_runs: datasetRunsTableCols,
  dataset_run_items_by_run: datasetRunItemsTableCols,
  experiments: experimentsTableCols,
  "experiment-items": experimentItemsTableCols,
  widgets: [
    { id: "environment", name: "Environment" },
    { id: "traceName", name: "Trace Name" },
    {
      id: "tags",
      name: dashboardFieldLabels.tags,
      aliases: dashboardFieldLabelAliases.tags,
    },
    { id: "release", name: "Release" },
    {
      id: "user",
      name: dashboardFieldLabels.user,
      aliases: dashboardFieldLabelAliases.user,
    },
    {
      id: "session",
      name: dashboardFieldLabels.session,
      aliases: dashboardFieldLabelAliases.session,
    },
    { id: "version", name: "Version" },
  ],
  dashboard: [
    { id: "traceName", name: "Trace Name" },
    {
      id: "tags",
      name: dashboardFieldLabels.tags,
      aliases: dashboardFieldLabelAliases.tags,
    },
    { id: "release", name: "Release" },
    {
      id: "user",
      name: dashboardFieldLabels.user,
      aliases: dashboardFieldLabelAliases.user,
    },
    { id: "version", name: "Version" },
  ],
};

function getColumnId(table: TableName, name: string): string | undefined {
  // TODO: make this more robust, will change with new filters
  // to give more leeway to LLMs, we check against name or id
  return tableCols[table]?.find((col) => {
    if (col.name === name || col.id === name) return true;
    return "aliases" in col && col.aliases?.includes(name) === true;
  })?.id;
}

function getColumnName(table: TableName, id: string): string | undefined {
  return tableCols[table]?.find((col) => col.id === id)?.name;
}

/** decodeObjectKey percent-decodes a filter key, keeping keys from older raw links as written */
function decodeObjectKey(key: string | undefined): string | undefined {
  if (key === undefined) return undefined;
  try {
    return decodeURIComponent(key);
  } catch {
    return key;
  }
}
