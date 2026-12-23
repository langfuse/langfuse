import { LISTABLE_SCORE_TYPES } from "../../domain/scores";
import { env } from "../../env";
import { queryClickhouseAst } from "../query-ast/exec";
import { getClickhouseKysely } from "../query-ast/dialect";
import { literal, withoutDedup } from "../query-ast/extensions";

/** Why the DISTINCT environment reads below skip dedup. */
const DISTINCT_VALUES_REASON =
  "distinct environments: an old row version adds at most an environment the project once used";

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
          .$call(withoutDedup(["traces"], DISTINCT_VALUES_REASON))
          .$if(fromTimestamp != null, (qb) =>
            qb.where("timestamp", ">=", fromTimestamp!),
          )
          .unionAll(
            db
              .selectFrom("observations")
              .select("environment")
              .distinct()
              .$call(withoutDedup(["observations"], DISTINCT_VALUES_REASON))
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
    .$call(withoutDedup(["scores"], DISTINCT_VALUES_REASON))
    .where(
      "data_type",
      "in",
      LISTABLE_SCORE_TYPES.map((t) => literal(t)),
    )
    .$if(fromTimestamp != null, (qb) =>
      qb.where("timestamp", ">=", fromTimestamp!),
    );

  // The events read may route to a dedicated ClickHouse service
  // (CLICKHOUSE_EVENTS_READ_ONLY_URL) while scores always read the primary, so
  // the two cannot share one query.
  const tracingEnvironmentsPromise = queryClickhouseAst(tracingQuery, {
    projectId,
    tags: { route: "environments.getEnvironmentsForProject" },
    preferredClickhouseService:
      writeMode === "legacy" ? "ReadOnly" : "EventsReadOnly",
  });

  const scoreEnvironmentsPromise = queryClickhouseAst(scoresQuery, {
    projectId,
    tags: { route: "environments.getEnvironmentsForProject" },
    preferredClickhouseService: "ReadOnly",
  });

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
