import { LISTABLE_SCORE_TYPES } from "../../domain/scores";
import { env } from "../../env";
import { compileClickhouseQuery } from "../query-ast/compile";
import type { WireRow } from "../query-ast/wireRow";
import { getClickhouseKysely } from "../query-ast/dialect";
import { literal } from "../query-ast/extensions";
// oxlint-disable-next-line @repo/no-restricted-clickhouse-imports -- existing use of the legacy ClickHouse query layer
import { queryClickhouse } from "./clickhouse";

export type EnvironmentFilterProps = {
  projectId: string;
  fromTimestamp?: Date;
};

export const getEnvironmentsForProject = async (
  props: EnvironmentFilterProps,
): Promise<{ environment: string }[]> => {
  const { projectId, fromTimestamp } = props;
  const writeMode = env.LANGFUSE_MIGRATION_V4_WRITE_MODE;
  const db = getClickhouseKysely();
  // The query bodies below carry no project_id filter of their own:
  // compileClickhouseQuery injects `project_id = {projectId}` into every
  // tenanted relation.

  // In dual/events_only write modes all tracing data lands in events_core (the
  // only populated source under events_only), so one scan covers traces and
  // observations. Legacy still reads the two separate tables and unions them.
  const tracingQuery =
    writeMode === "legacy"
      ? db
          .selectFrom("traces")
          .select("environment")
          .distinct()
          .$if(fromTimestamp != null, (qb) =>
            qb.where("timestamp", ">=", fromTimestamp!),
          )
          .unionAll(
            db
              .selectFrom("observations")
              .select("environment")
              .distinct()
              .$if(fromTimestamp != null, (qb) =>
                qb.where("start_time", ">=", fromTimestamp!),
              ),
          )
      : db
          .selectFrom("events")
          .select("environment")
          .distinct()
          .$if(fromTimestamp != null, (qb) =>
            qb.where("start_time", ">=", fromTimestamp!),
          );

  const scoresQuery = db
    .selectFrom("scores")
    .select("environment")
    .distinct()
    .where(
      "data_type",
      "in",
      LISTABLE_SCORE_TYPES.map((t) => literal(t)),
    )
    .$if(fromTimestamp != null, (qb) =>
      qb.where("timestamp", ">=", fromTimestamp!),
    );

  const tracing = compileClickhouseQuery(tracingQuery, projectId);
  const scores = compileClickhouseQuery(scoresQuery, projectId);

  // The events read may route to a dedicated ClickHouse service
  // (CLICKHOUSE_EVENTS_READ_ONLY_URL) while scores always read the primary, so
  // the two cannot share one query.
  const tracingEnvironmentsPromise = queryClickhouse<
    WireRow<typeof tracingQuery>
  >({
    query: tracing.sql,
    params: tracing.params,
    tags: { projectId, route: "environments.getEnvironmentsForProject" },
    preferredClickhouseService:
      writeMode === "legacy" ? "ReadOnly" : "EventsReadOnly",
  });

  const scoreEnvironmentsPromise = queryClickhouse<WireRow<typeof scoresQuery>>(
    {
      query: scores.sql,
      params: scores.params,
      tags: { projectId, route: "environments.getEnvironmentsForProject" },
      preferredClickhouseService: "ReadOnly",
    },
  );

  const results = (
    await Promise.all([tracingEnvironmentsPromise, scoreEnvironmentsPromise])
  ).flat();

  // "default" always exists as a selectable environment even when no rows have
  // been written under it, so it is not guaranteed to appear in the scan.
  results.push({ environment: "default" });

  return Array.from(new Set(results.map((e) => e.environment))).map(
    (environment) => ({
      environment,
    }),
  );
};
