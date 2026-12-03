import {
  generateObservationsForPublicApi as _generateObservationsForPublicApi,
  getObservationsCountForPublicApi as _getObservationsCountForPublicApi,
  observationsTableUiColumnDefinitions,
} from "@langfuse/shared/src/server";
import {
  // oxlint-disable-next-line @repo/no-restricted-clickhouse-imports -- existing use of the legacy ClickHouse query layer
  createPublicApiObservationsColumnMapping,
  // oxlint-disable-next-line @repo/no-restricted-clickhouse-imports -- existing use of the legacy ClickHouse query layer
  deriveFilters,
  // oxlint-disable-next-line @repo/no-restricted-clickhouse-imports -- existing use of the legacy ClickHouse query layer
  StringFilter,
} from "@langfuse/shared/src/server/queries/clickhouse-sql";
import { observationsTableCols, type FilterState } from "@langfuse/shared";

type ObservationsApiQueryProps = {
  page: number;
  limit: number;
  projectId: string;
  traceId?: string;
  userId?: string;
  level?: string;
  name?: string;
  type?: string;
  environment?: string | string[];
  parentObservationId?: string;
  fromStartTime?: string;
  toStartTime?: string;
  version?: string;
  advancedFilters?: FilterState;
};

const publicApiObservationsFilterParams =
  createPublicApiObservationsColumnMapping();

function buildObservationsFilter(props: ObservationsApiQueryProps) {
  const { advancedFilters, ...simpleFilterProps } = props;
  const chFilter = deriveFilters(
    simpleFilterProps,
    publicApiObservationsFilterParams,
    advancedFilters,
    observationsTableUiColumnDefinitions.filter(
      (c) => c.clickhouseTableName !== "scores",
    ),
    observationsTableCols,
  );

  const filteredChFilter = chFilter.filter(
    (f) => f.clickhouseTable !== "scores",
  );

  filteredChFilter.push(
    // oxlint-disable-next-line typescript/no-deprecated -- existing use of the legacy ClickHouse query layer
    new StringFilter({
      clickhouseTable: "observations",
      field: "project_id",
      operator: "=",
      value: props.projectId,
    }),
  );
  return filteredChFilter;
}

export const generateObservationsForPublicApi = (
  props: ObservationsApiQueryProps,
) => {
  const filter = buildObservationsFilter(props);
  return _generateObservationsForPublicApi({
    projectId: props.projectId,
    filter,
    pagination: { limit: props.limit, page: props.page },
  });
};

export const getObservationsCountForPublicApi = (
  props: ObservationsApiQueryProps,
) => {
  const filter = buildObservationsFilter(props);
  return _getObservationsCountForPublicApi({
    projectId: props.projectId,
    filter,
  });
};
