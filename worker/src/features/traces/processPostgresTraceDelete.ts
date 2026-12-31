import { AnnotationQueueObjectType, prisma } from "@langfuse/shared/src/db";
import {
  deleteAnnotationQueueItemsByObjectIds,
  logger,
  traceException,
} from "@langfuse/shared/src/server";

// Filtering on these ids lets Postgres use the
// (project_id, job_configuration_id, job_input_trace_id) index instead of
// scanning every job execution of the project. job_configuration_id
// references evaluation_rules, legacy job_configurations, or, for batch runs
// of evaluators without a rule, evaluators.
const getJobConfigurationIds = async (projectId: string) => {
  const [evaluationRules, jobConfigurations, evaluators] = await Promise.all([
    prisma.evaluationRule.findMany({
      where: { projectId },
      select: { id: true },
    }),
    prisma.jobConfiguration.findMany({
      where: { projectId },
      select: { id: true },
    }),
    prisma.evaluator.findMany({
      where: { projectId },
      select: { id: true },
    }),
  ]);
  return [
    ...new Set(
      [...evaluationRules, ...jobConfigurations, ...evaluators].map(
        (r) => r.id,
      ),
    ),
  ];
};

export const processPostgresTraceDelete = async (
  projectId: string,
  traceIds: string[],
) => {
  logger.info(
    `Deleting traces ${JSON.stringify(traceIds)} in project ${projectId} from Postgres`,
  );
  try {
    // Annotation queue items reference traces by objectId with no foreign key to
    // ClickHouse, so deleting the trace would otherwise leave orphaned items that
    // render "Trace not found" in the review UI. See langfuse/langfuse#12852.
    const deletedQueueItems = await deleteAnnotationQueueItemsByObjectIds({
      projectId,
      objectType: AnnotationQueueObjectType.TRACE,
      objectIds: traceIds,
    });
    if (deletedQueueItems > 0) {
      logger.info(
        `Deleted ${deletedQueueItems} annotation queue items referencing deleted traces in project ${projectId}`,
      );
    }

    const jobConfigurationIds = await getJobConfigurationIds(projectId);
    if (jobConfigurationIds.length === 0) return;

    await prisma.jobExecution.deleteMany({
      where: {
        projectId: projectId,
        jobConfigurationId: {
          in: jobConfigurationIds,
        },
        jobInputTraceId: {
          in: traceIds,
        },
      },
    });
  } catch (e) {
    logger.error(
      `Error deleting trace ${JSON.stringify(traceIds)} in project ${projectId} from Postgres`,
      e,
    );
    traceException(e);
    throw e;
  }
};
