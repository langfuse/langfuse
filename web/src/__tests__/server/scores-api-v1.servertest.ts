/* oxlint-disable radix -- baseline before rule enablement */
import {
  clickhouseClient,
  createObservation,
  createDatasetRunScore,
  createTraceScore,
  createTrace,
  createSessionScore,
  getScoresByIds,
  getScoreById,
  createObservationsCh,
  createScoresCh,
  createTracesCh,
  createOrgProjectAndApiKey,
  toClickhouseDateTime,
  ScoreBody,
} from "@langfuse/shared/src/server";
import {
  makeAPICall,
  makeZodVerifiedAPICall,
} from "@/src/__tests__/test-utils";
import {
  DeleteScoreResponseV1,
  GetScoreResponseV1,
  GetScoresResponseV1,
  NumericData,
  PostScoreBodyV1,
} from "@langfuse/shared";
import { prisma } from "@langfuse/shared/src/db";
import { v4 } from "uuid";
import { z } from "zod";
import waitForExpect from "wait-for-expect";

type IngestionAttributionRow = {
  ingestion_api_key: string;
  ingestion_sdk_name: string;
  ingestion_sdk_version: string;
};

const getScoreIngestionAttribution = async (
  projectId: string,
  scoreId: string,
) => {
  const result = await clickhouseClient().query({
    query: `
      SELECT
        ingestion_api_key,
        ingestion_sdk_name,
        ingestion_sdk_version
      FROM scores
      WHERE project_id = {projectId: String}
        AND id = {scoreId: String}
      ORDER BY event_ts DESC
      LIMIT 1
    `,
    query_params: {
      projectId,
      scoreId,
    },
    format: "JSONEachRow",
  });

  const rows = await result.json<IngestionAttributionRow>();
  return rows[0];
};

// GetScoreResponseV1 is a union whose TEXT variant carries no `value`; the
// scores asserted below are NUMERIC, so narrow to the value-carrying variants.
type APIScoreV1WithValue = Extract<
  z.infer<typeof GetScoreResponseV1>,
  { value: number }
>;

describe("score schema omission compatibility", () => {
  it.each([
    { name: "public API", schema: PostScoreBodyV1 },
    { name: "ingestion", schema: ScoreBody },
  ])("accepts inferred score types through $name", ({ schema }) => {
    for (const value of [0.5, "positive"]) {
      const input = { name: "inferred score", traceId: "trace-id", value };
      const parsed = schema.parse(input);

      expect(parsed).toMatchObject(input);
      expect(parsed).not.toHaveProperty("dataType");
      expect(schema.safeParse({ ...input, dataType: null }).success).toBe(
        false,
      );
      expect(schema.safeParse({ ...input, dataType: "UNKNOWN" }).success).toBe(
        false,
      );
    }
  });

  it("accepts numeric score data without a string value", () => {
    expect(NumericData.parse({ dataType: "NUMERIC" })).toEqual({
      dataType: "NUMERIC",
    });
    expect(
      NumericData.safeParse({ dataType: "NUMERIC", stringValue: null }).success,
    ).toBe(true);
    expect(
      NumericData.safeParse({ dataType: "NUMERIC", stringValue: "positive" })
        .success,
    ).toBe(false);
  });
});

describe("/api/public/scores API Endpoint", () => {
  describe("GET /api/public/scores/:scoreId", () => {
    it("should GET a score", async () => {
      const { projectId, auth } = await createOrgProjectAndApiKey();

      const scoreId = v4();
      const traceId = v4();
      const score = createTraceScore({
        id: scoreId,
        environment: "default",
        project_id: projectId,
        trace_id: traceId,
        name: "Test Score",
        timestamp: Date.now(),
        observation_id: v4(),
        value: 100.5,
        source: "API",
        comment: "comment",
        metadata: { "test-key": "test-value" },
        data_type: "NUMERIC" as const,
        created_at: Date.now(),
        updated_at: Date.now(),
        event_ts: Date.now(),
        is_deleted: 0,
      });

      await createScoresCh([score]);

      const getScore = await makeZodVerifiedAPICall(
        GetScoreResponseV1,
        "GET",
        `/api/public/scores/${scoreId}`,
        undefined,
        auth,
      );

      expect(getScore.status).toBe(200);
      expect(getScore.body).toMatchObject({
        id: scoreId,
        name: "Test Score",
        value: 100.5,
        comment: "comment",
        metadata: { "test-key": "test-value" },
        source: "API",
        traceId,
        observationId: score.observation_id,
        dataType: "NUMERIC",
      });
    });

    it("should GET a text score", async () => {
      const { projectId, auth } = await createOrgProjectAndApiKey();

      const scoreId = v4();
      const traceId = v4();
      const score = createTraceScore({
        id: scoreId,
        project_id: projectId,
        trace_id: traceId,
        name: "Text Score",
        timestamp: Date.now(),
        value: 0,
        string_value: "Great explanation",
        source: "API",
        comment: "comment",
        data_type: "TEXT" as const,
        created_at: Date.now(),
        updated_at: Date.now(),
        event_ts: Date.now(),
        is_deleted: 0,
      });

      await createScoresCh([score]);

      const getScore = await makeZodVerifiedAPICall(
        GetScoreResponseV1,
        "GET",
        `/api/public/scores/${scoreId}`,
        undefined,
        auth,
      );

      expect(getScore.status).toBe(200);
      expect(getScore.body).toMatchObject({
        id: scoreId,
        name: "Text Score",
        stringValue: "Great explanation",
        comment: "comment",
        source: "API",
        traceId,
        dataType: "TEXT",
      });
      expect(getScore.body).not.toHaveProperty("value");
    });

    it("should GET score with minimal score data and minimal trace data", async () => {
      const { projectId, auth } = await createOrgProjectAndApiKey();

      const minimalTraceId = v4();

      const trace = createTrace({
        id: minimalTraceId,
        project_id: projectId,
      });
      await createTracesCh([trace]);

      const minimalScoreId = v4();

      const score = createTraceScore({
        id: minimalScoreId,
        project_id: projectId,
        trace_id: minimalTraceId,
        name: "score-name",
        value: 100.5,
        source: "API",
        comment: null,
        observation_id: null,
      });
      await createScoresCh([score]);

      const fetchedScore = await makeZodVerifiedAPICall(
        GetScoreResponseV1,
        "GET",
        `/api/public/scores/${minimalScoreId}`,
        undefined,
        auth,
      );

      expect(fetchedScore.status).toBe(200);
    });
  });

  describe("DELETE /api/public/scores/:scoreId", () => {
    it("should delete a score", async () => {
      // Setup
      const { projectId, auth } = await createOrgProjectAndApiKey();

      const scoreId = v4();

      const score = createTraceScore({
        id: scoreId,
        project_id: projectId,
      });
      await createScoresCh([score]);

      // When
      const deleteResponse = await makeZodVerifiedAPICall(
        DeleteScoreResponseV1,
        "DELETE",
        `/api/public/scores/${scoreId}`,
        undefined,
        auth,
        202,
      );

      // Then
      expect(deleteResponse.status).toBe(202);
      await waitForExpect(async () => {
        const scores = await getScoresByIds(projectId, [scoreId]);
        expect(scores).toHaveLength(0);
      });
    });
  });

  describe("POST /api/public/scores", () => {
    it("should ingest multiple scores posted as a list", async () => {
      const { projectId, auth } = await createOrgProjectAndApiKey();
      const traceId = v4();
      await createTracesCh([
        createTrace({ id: traceId, project_id: projectId }),
      ]);

      const scoreIds = [v4(), v4()];
      const response = await makeAPICall(
        "POST",
        "/api/public/scores",
        scoreIds.map((id, index) => ({
          id,
          traceId,
          name: `batch-score-${index}`,
          value: index + 1,
        })),
        auth,
      );

      expect(response.status).toBe(202);
      expect(response.body).toEqual({ message: "Accepted" });

      await waitForExpect(async () => {
        const scores = await getScoresByIds(projectId, scoreIds);
        expect(scores).toHaveLength(2);
        expect(scores).toEqual(
          expect.arrayContaining(
            scoreIds.map((id, index) =>
              expect.objectContaining({
                id,
                name: `batch-score-${index}`,
                value: index + 1,
              }),
            ),
          ),
        );
      });
    });

    it.each([
      ["with Z", "2026-01-15T10:20:30.123Z"],
      ["with a +02:00 offset", "2026-01-15T12:20:30.123+02:00"],
    ])("should store a single score timestamp %s", async (_, timestamp) => {
      const { projectId, auth } = await createOrgProjectAndApiKey();
      const scoreId = v4();

      const response = await makeAPICall(
        "POST",
        "/api/public/scores",
        {
          id: scoreId,
          traceId: v4(),
          name: "timestamped-score",
          value: 1,
          timestamp,
        },
        auth,
      );
      expect(response.status).toBe(200);

      await waitForExpect(async () => {
        const score = await getScoreById({ projectId, scoreId });
        expect(score?.timestamp).toEqual(new Date(timestamp));
      });
    });

    it("should default the score timestamp to now", async () => {
      const { projectId, auth } = await createOrgProjectAndApiKey();
      const scoreId = v4();
      const before = Date.now();

      const response = await makeAPICall(
        "POST",
        "/api/public/scores",
        { id: scoreId, traceId: v4(), name: "untimestamped-score", value: 1 },
        auth,
      );
      expect(response.status).toBe(200);

      await waitForExpect(async () => {
        const score = await getScoreById({ projectId, scoreId });
        expect(score?.timestamp.getTime()).toBeGreaterThanOrEqual(before);
        expect(score?.timestamp.getTime()).toBeLessThanOrEqual(Date.now());
      });
    });

    it.each([
      ["without an offset", "2026-01-15T10:20:30.123"],
      ["with a space separator", "2026-01-15 10:20:30"],
    ])("should reject a single score timestamp %s", async (_, timestamp) => {
      const { auth } = await createOrgProjectAndApiKey();

      const response = await makeAPICall(
        "POST",
        "/api/public/scores",
        {
          traceId: v4(),
          name: "bad-timestamp",
          value: 1,
          timestamp,
        },
        auth,
      );

      expect(response.status).toBe(400);
    });

    it("should apply per-item timestamps in a batch with mixed timestamps", async () => {
      const { projectId, auth } = await createOrgProjectAndApiKey();
      const traceId = v4();
      const [firstId, secondId, defaultId] = [v4(), v4(), v4()];
      const firstTimestamp = "2026-01-15T10:20:30.123Z";
      const secondTimestamp = "2025-06-01T08:00:00.000+02:00";
      const before = Date.now();

      const response = await makeAPICall(
        "POST",
        "/api/public/scores",
        [
          {
            id: firstId,
            traceId,
            name: "batch-ts",
            value: 1,
            timestamp: firstTimestamp,
          },
          {
            id: secondId,
            traceId,
            name: "batch-ts",
            value: 2,
            timestamp: secondTimestamp,
          },
          { id: defaultId, traceId, name: "batch-ts", value: 3 },
        ],
        auth,
      );

      expect(response.status).toBe(202);

      await waitForExpect(async () => {
        const scores = await getScoresByIds(projectId, [
          firstId,
          secondId,
          defaultId,
        ]);
        const timestampById = new Map(
          scores.map((score) => [score.id, score.timestamp.getTime()]),
        );
        expect(timestampById.get(firstId)).toBe(
          new Date(firstTimestamp).getTime(),
        );
        expect(timestampById.get(secondId)).toBe(
          new Date(secondTimestamp).getTime(),
        );
        expect(timestampById.get(defaultId)).toBeGreaterThanOrEqual(before);
      });
    });

    it("should accept a batch body larger than the 1 MB default limit", async () => {
      const { auth } = await createOrgProjectAndApiKey();
      const comment = "x".repeat(400_000);

      const response = await makeAPICall(
        "POST",
        "/api/public/scores",
        [0, 1, 2].map((index) => ({
          traceId: v4(),
          name: `large-batch-${index}`,
          value: index,
          comment,
        })),
        auth,
      );

      expect(response.status).toBe(202);
    });

    it("should reject only the batch item with an invalid timestamp", async () => {
      const { projectId, auth } = await createOrgProjectAndApiKey();
      const validId = v4();

      const response = await makeAPICall<{
        accepted: number;
        rejected: number;
        errors: { message: string }[];
      }>(
        "POST",
        "/api/public/scores",
        [
          { id: validId, traceId: v4(), name: "valid", value: 1 },
          {
            traceId: v4(),
            name: "invalid-timestamp",
            value: 1,
            timestamp: "2026-01-15T10:20:30",
          },
        ],
        auth,
      );

      expect(response.status).toBe(207);
      expect(response.body).toEqual({
        accepted: 1,
        rejected: 1,
        errors: [{ message: expect.stringContaining("timestamp") }],
      });
      await waitForExpect(async () => {
        const scores = await getScoresByIds(projectId, [validId]);
        expect(scores).toHaveLength(1);
      });
    });

    it("should summarize accepted and rejected scores in a partially failed batch", async () => {
      const { auth } = await createOrgProjectAndApiKey();
      const response = await makeAPICall<{
        accepted: number;
        rejected: number;
        errors: { message: string }[];
      }>(
        "POST",
        "/api/public/scores",
        [
          { name: "accepted-score", value: 1, traceId: v4() },
          { id: "bad\r", name: "rejected-score", value: 1, traceId: v4() },
          { value: 1, traceId: v4() },
          {
            name: "wrong-type",
            dataType: "NUMERIC",
            value: "great",
            traceId: v4(),
          },
          null,
        ],
        auth,
      );

      expect(response.status).toBe(207);
      expect(response.body).toEqual({
        accepted: 1,
        rejected: 4,
        errors: expect.arrayContaining([
          { message: expect.stringContaining("name") },
          { message: expect.stringContaining("value") },
          { message: expect.stringContaining("null") },
          {
            message: expect.stringContaining(
              "ID cannot contain carriage return characters",
            ),
          },
        ]),
      });
    });

    it("should create score for a trace", async () => {
      const traceId = v4();

      const { projectId, auth } = await createOrgProjectAndApiKey();

      const trace = createTrace({
        id: traceId,
        project_id: projectId,
      });
      await createTracesCh([trace]);

      const scoreId = v4();

      const score = createTraceScore({
        id: scoreId,
        project_id: projectId,
        trace_id: traceId,
        name: "score-name",
        value: 100.5,
        source: "API",
        comment: "comment",
        metadata: { "test-key": "test-value" },
        observation_id: null,
        environment: "production",
      });
      await createScoresCh([score]);

      const fetchedScore = await makeZodVerifiedAPICall(
        GetScoreResponseV1,
        "GET",
        `/api/public/scores/${scoreId}`,
        undefined,
        auth,
      );

      expect(fetchedScore.body?.id).toBe(scoreId);
      expect(fetchedScore.body?.traceId).toBe(traceId);
      expect(fetchedScore.body?.name).toBe("score-name");
      expect((fetchedScore.body as APIScoreV1WithValue)?.value).toBe(100.5);
      expect(fetchedScore.body?.observationId).toBeNull();
      expect(fetchedScore.body?.comment).toBe("comment");
      expect(fetchedScore.body?.source).toBe("API");
      expect(fetchedScore.body?.projectId).toBe(projectId);
      expect(fetchedScore.body?.environment).toBe("production");
      expect(fetchedScore.body?.metadata).toEqual({ "test-key": "test-value" });
    });

    it("should update score for a trace", async () => {
      const traceId = v4();

      const { projectId, auth } = await createOrgProjectAndApiKey();

      const trace = createTrace({
        id: traceId,
        project_id: projectId,
      });
      await createTracesCh([trace]);

      const scoreId = v4();
      const now = Date.now();

      const score = createTraceScore({
        id: scoreId,
        project_id: projectId,
        trace_id: traceId,
        name: "score-name",
        value: 100.5,
        source: "API",
        comment: "comment",
        metadata: { "test-key": "test-value" },
        observation_id: null,
        environment: "production",
        updated_at: now,
        event_ts: now,
      });
      await createScoresCh([score]);

      const updatedScore = {
        ...score,
        value: 200.5,
        metadata: { "test-key": "test-value-updated" },
        updated_at: toClickhouseDateTime(now + 1),
        event_ts: toClickhouseDateTime(now + 1),
      };
      await createScoresCh([updatedScore]);

      const fetchedScore = await makeZodVerifiedAPICall(
        GetScoreResponseV1,
        "GET",
        `/api/public/scores/${scoreId}`,
        undefined,
        auth,
      );

      expect(fetchedScore.body?.id).toBe(scoreId);
      expect(fetchedScore.body?.traceId).toBe(traceId);
      expect(fetchedScore.body?.name).toBe("score-name");
      expect((fetchedScore.body as APIScoreV1WithValue)?.value).toBe(200.5);
      expect(fetchedScore.body?.observationId).toBeNull();
      expect(fetchedScore.body?.comment).toBe("comment");
      expect(fetchedScore.body?.source).toBe("API");
      expect(fetchedScore.body?.projectId).toBe(projectId);
      expect(fetchedScore.body?.environment).toBe("production");
      expect(fetchedScore.body?.metadata).toEqual({
        "test-key": "test-value-updated",
      });
    });

    it("should post score with score config and queue id if in valid range", async () => {
      const configId = v4();
      const traceId = v4();
      const scoreId = v4();
      const queueId = v4();

      const { projectId, auth } = await createOrgProjectAndApiKey();

      const config = await prisma.scoreConfig.create({
        data: {
          name: "score-name",
          id: configId,
          dataType: "NUMERIC",
          maxValue: 100,
          projectId: projectId,
        },
      });

      const trace = createTrace({
        id: traceId,
        project_id: projectId,
      });
      await createTracesCh([trace]);

      const score = createTraceScore({
        id: scoreId,
        project_id: projectId,
        trace_id: traceId,
        name: "score-name",
        value: 100,
        source: "API",
        comment: "comment",
        metadata: { "test-key": "test-value" },
        observation_id: null,
        environment: "production",
        config_id: config.id,
        queue_id: queueId,
      });
      await createScoresCh([score]);

      const fetchedScore = await makeZodVerifiedAPICall(
        GetScoreResponseV1,
        "GET",
        `/api/public/scores/${scoreId}`,
        undefined,
        auth,
      );

      expect(fetchedScore.body?.id).toBe(scoreId);
      expect(fetchedScore.body?.traceId).toBe(traceId);
      expect(fetchedScore.body?.name).toBe("score-name");
      expect((fetchedScore.body as APIScoreV1WithValue)?.value).toBe(100);
      expect(fetchedScore.body?.configId).toBe(configId);
      expect(fetchedScore.body?.observationId).toBeNull();
      expect(fetchedScore.body?.comment).toBe("comment");
      expect(fetchedScore.body?.source).toBe("API");
      expect(fetchedScore.body?.projectId).toBe(projectId);
      expect(fetchedScore.body?.environment).toBe("production");
      expect(fetchedScore.body?.queueId).toBe(queueId);
      expect(fetchedScore.body?.metadata).toEqual({
        "test-key": "test-value",
      });
    });
  });

  describe("GET /api/public/scores", () => {
    it("clamps Hobby score access to the last 30 days", async () => {
      const fixture = await createOrgProjectAndApiKey({ plan: "Hobby" });
      const oldId = v4();
      const recentId = v4();
      const traceId = v4();
      await createTracesCh([
        createTrace({
          id: traceId,
          project_id: fixture.projectId,
          timestamp: Date.now() - 24 * 60 * 60 * 1000,
        }),
      ]);
      await createScoresCh([
        createTraceScore({
          id: oldId,
          project_id: fixture.projectId,
          trace_id: traceId,
          timestamp: Date.now() - 100 * 24 * 60 * 60 * 1000,
        }),
        createTraceScore({
          id: recentId,
          project_id: fixture.projectId,
          trace_id: traceId,
          timestamp: Date.now() - 24 * 60 * 60 * 1000,
        }),
      ]);

      const response = await makeZodVerifiedAPICall(
        GetScoresResponseV1,
        "GET",
        "/api/public/scores",
        undefined,
        fixture.auth,
      );

      expect(response.body.data.map((score) => score.id)).toContain(recentId);
      expect(response.body.data.map((score) => score.id)).not.toContain(oldId);
    });

    it("#6396: should correctly list 100s of scores", async () => {
      const { projectId, auth } = await createOrgProjectAndApiKey();

      // Create a trace to associate with all scores
      const traceId = v4();
      const trace = createTrace({
        id: traceId,
        project_id: projectId,
      });
      await createTracesCh([trace]);

      // Create observation to associate with scores
      const observationId = v4();
      const observation = createObservation({
        id: observationId,
        project_id: projectId,
        type: "GENERATION",
      });
      await createObservationsCh([observation]);

      // Create about 200 scores
      const totalScores = 220;
      const scores = [];

      for (let i = 0; i < totalScores; i++) {
        scores.push(
          createTraceScore({
            id: v4(),
            project_id: projectId,
            trace_id: traceId,
            name: `score-${i}`,
            value: i,
            data_type: "NUMERIC",
            observation_id: observationId,
          }),
        );
      }

      await createScoresCh(scores);

      // Define page size smaller than total to ensure pagination
      const pageSize = 50;
      let page = 1;
      let totalFetched = 0;
      let hasMorePages = true;

      // Fetch all pages and verify count matches
      while (hasMorePages) {
        const response = await makeZodVerifiedAPICall(
          GetScoresResponseV1,
          "GET",
          `/api/public/scores?limit=${pageSize}&page=${page}`,
          undefined,
          auth,
        );

        expect(response.status).toBe(200);

        // Verify metadata is accurate
        expect(response.body.meta).toMatchObject({
          page,
          limit: pageSize,
          totalItems: totalScores,
          totalPages: 5, // totalScores / pageSize
        });

        // Count fetched items
        totalFetched += response.body.data.length;

        for (const score of response.body.data) {
          expect(score).toMatchObject({
            traceId,
            observationId,
            dataType: "NUMERIC",
          });
          expect(score.name).toMatch(/^score-\d+$/);
          expect((score as APIScoreV1WithValue).value).toBe(
            parseInt(score.name.split("-")[1]),
          );
        }

        // Check if we need to fetch more pages
        hasMorePages = page <= response.body.meta.totalPages;
        page++;
      }

      // Verify we fetched exactly the number of scores we created
      expect(totalFetched).toBe(totalScores);
    });

    describe("should Filter scores", () => {
      let configId = "";
      const userId = "user-name";
      const traceTags = ["prod", "test"];
      const traceTags_2 = ["staging", "dev"];
      const scoreName = "score-name";
      const queryUserName = `userId=${userId}&name=${scoreName}`;
      const traceId = v4();
      const traceId_2 = v4();
      const traceId_3 = v4();
      const generationId = v4();
      const sessionId = v4();
      const datasetRunId = v4();
      const scoreId_1 = v4();
      const scoreId_2 = v4();
      const scoreId_3 = v4();
      const scoreId_4 = v4();
      const scoreId_5 = v4();
      const scoreId_6 = v4();
      const scoreId_7 = v4();
      const scoreId_8 = v4();
      const textScoreId_1 = v4();
      const textScoreId_2 = v4();
      let authentication: string;
      let newProjectId: string;

      beforeAll(async () => {
        const { projectId, auth } = await createOrgProjectAndApiKey();
        authentication = auth;
        newProjectId = projectId;

        const trace = createTrace({
          id: traceId,
          project_id: newProjectId,
          user_id: userId,
          tags: traceTags,
        });

        const trace_2 = createTrace({
          id: traceId_2,
          project_id: newProjectId,
          user_id: userId,
          tags: traceTags_2,
        });

        const trace_3 = createTrace({
          id: traceId_3,
          project_id: newProjectId,
          user_id: userId,
          tags: ["staging"],
          environment: "production",
        });

        const generation = createObservation({
          id: generationId,
          project_id: newProjectId,
          type: "GENERATION",
        });

        const [config] = await Promise.all([
          prisma.scoreConfig.create({
            data: {
              name: scoreName,
              dataType: "NUMERIC",
              maxValue: 100,
              projectId: newProjectId,
            },
          }),
          createTracesCh([trace, trace_2, trace_3]),
          createObservationsCh([generation]),
        ]);

        configId = config.id;

        const score1 = createTraceScore({
          id: scoreId_1,
          project_id: newProjectId,
          trace_id: traceId,
          name: scoreName,
          value: 10.5,
          data_type: "NUMERIC",
          observation_id: generationId,
          config_id: config.id,
          comment: "comment",
        });

        const score2 = createTraceScore({
          id: scoreId_2,
          project_id: newProjectId,
          trace_id: traceId,
          name: scoreName,
          value: 50.5,
          data_type: "NUMERIC",
          observation_id: generationId,
          comment: "comment",
        });

        const score3 = createTraceScore({
          id: scoreId_3,
          project_id: newProjectId,
          trace_id: traceId,
          name: scoreName,
          value: 100.8,
          data_type: "NUMERIC",
          observation_id: generationId,
          comment: "comment",
        });

        const score4 = createTraceScore({
          id: scoreId_4,
          project_id: newProjectId,
          trace_id: traceId_2,
          name: "other-score-name",
          value: 0,
          string_value: "best",
          data_type: "CATEGORICAL",
          comment: "comment",
        });

        const score5 = createTraceScore({
          id: scoreId_5,
          project_id: newProjectId,
          trace_id: traceId_3,
          name: "other-score-name",
          value: 0,
          data_type: "CATEGORICAL",
          string_value: "test",
          comment: "comment",
          environment: "production",
        });

        const textScore1 = createTraceScore({
          id: textScoreId_1,
          project_id: newProjectId,
          trace_id: traceId_2,
          name: "text-score-name",
          data_type: "TEXT",
          string_value: "text-value-1",
          value: 0,
        });

        const textScore2 = createTraceScore({
          id: textScoreId_2,
          project_id: newProjectId,
          trace_id: traceId_3,
          name: "text-score-name",
          data_type: "TEXT",
          string_value: "text-value-2",
          value: 0,
        });

        const sessionScore1 = createSessionScore({
          id: scoreId_6,
          project_id: newProjectId,
          session_id: sessionId,
          name: scoreName,
          value: 100.5,
          data_type: "NUMERIC",
        });

        const sessionScore2 = createSessionScore({
          id: scoreId_7,
          project_id: newProjectId,
          session_id: sessionId,
          name: "session-score-name",
          value: 100.5,
          data_type: "NUMERIC",
        });

        const datasetRunScore = createDatasetRunScore({
          id: scoreId_8,
          project_id: newProjectId,
          dataset_run_id: datasetRunId,
          name: scoreName,
          value: 100.5,
          data_type: "NUMERIC",
        });

        await createScoresCh([
          score1,
          score2,
          score3,
          score4,
          score5,
          textScore1,
          textScore2,
          sessionScore1,
          sessionScore2,
          datasetRunScore,
        ]);
      });

      it("get all trace scores", async () => {
        const getAllScore = await makeZodVerifiedAPICall(
          GetScoresResponseV1,
          "GET",
          `/api/public/scores`,
          undefined,
          authentication,
        );
        expect(getAllScore.status).toBe(200);
        expect(getAllScore.body.meta).toMatchObject({
          page: 1,
          limit: 50,
          totalItems: 7, // 10 scores in total, but only 7 are trace scores
          totalPages: 1,
        });
        for (const val of getAllScore.body.data) {
          expect(val).toMatchObject({
            traceId: expect.any(String),
          });
        }
      });

      it("get all scores for config", async () => {
        const getAllScore = await makeZodVerifiedAPICall(
          GetScoresResponseV1,
          "GET",
          `/api/public/scores?configId=${configId}`,
          undefined,
          authentication,
        );

        expect(getAllScore.status).toBe(200);
        expect(getAllScore.body.meta).toMatchObject({
          page: 1,
          limit: 50,
          totalItems: 1,
          totalPages: 1,
        });
        for (const val of getAllScore.body.data) {
          expect(val).toMatchObject({
            traceId: traceId,
            observationId: generationId,
            configId: configId,
          });
        }
      });

      it("get all scores for numeric data type", async () => {
        const getAllScore = await makeZodVerifiedAPICall(
          GetScoresResponseV1,
          "GET",
          `/api/public/scores?dataType=NUMERIC`,
          undefined,
          authentication,
        );

        expect(getAllScore.status).toBe(200);
        expect(getAllScore.body.meta).toMatchObject({
          page: 1,
          limit: 50,
          totalItems: 3,
          totalPages: 1,
        });
        for (const val of getAllScore.body.data) {
          expect(val).toMatchObject({
            traceId: traceId,
            observationId: generationId,
            dataType: "NUMERIC",
          });
        }
      });

      it("get all scores for text data type", async () => {
        const getAllScore = await makeZodVerifiedAPICall(
          GetScoresResponseV1,
          "GET",
          `/api/public/scores?dataType=TEXT`,
          undefined,
          authentication,
        );

        expect(getAllScore.status).toBe(200);
        expect(getAllScore.body.meta).toMatchObject({
          page: 1,
          limit: 50,
          totalItems: 2,
          totalPages: 1,
        });
        for (const val of getAllScore.body.data) {
          expect(val).toMatchObject({
            dataType: "TEXT",
            name: "text-score-name",
          });
          expect(val.stringValue).toContain("text-value");
        }
      });

      it("get all scores for trace tag 'prod'", async () => {
        const getAllScore = await makeZodVerifiedAPICall(
          GetScoresResponseV1,
          "GET",
          `/api/public/scores?traceTags=prod`,
          undefined,
          authentication,
        );

        expect(getAllScore.status).toBe(200);
        expect(getAllScore.body.meta).toMatchObject({
          page: 1,
          limit: 50,
          totalItems: 3,
          totalPages: 1,
        });
        for (const val of getAllScore.body.data) {
          expect(val.traceId).toBe(traceId);
          expect(val.trace?.tags?.sort()).toEqual(["prod", "test"].sort());
          expect(val.trace?.userId).toBe("user-name");
        }
      });

      it("get all scores for environment 'production'", async () => {
        const getAllScore = await makeZodVerifiedAPICall(
          GetScoresResponseV1,
          "GET",
          `/api/public/scores?environment=production`,
          undefined,
          authentication,
        );

        expect(getAllScore.status).toBe(200);
        expect(getAllScore.body.meta).toMatchObject({
          page: 1,
          limit: 50,
          totalItems: 1,
          totalPages: 1,
        });
        for (const val of getAllScore.body.data) {
          expect(val).toMatchObject({
            traceId: traceId_3,
            trace: {
              userId: "user-name",
              tags: ["staging"],
              environment: "production",
            },
            environment: "production",
          });
        }
      });

      it("get all scores for trace tags 'staging' and 'dev'", async () => {
        const getAllScore = await makeZodVerifiedAPICall(
          GetScoresResponseV1,
          "GET",
          `/api/public/scores?traceTags=${["staging", "dev"]}`,
          undefined,
          authentication,
        );

        expect(getAllScore.status).toBe(200);
        expect(getAllScore.body.meta).toMatchObject({
          page: 1,
          limit: 50,
          totalItems: 2,
          totalPages: 1,
        });
        for (const val of getAllScore.body.data) {
          expect(val).toMatchObject({
            traceId: traceId_2,
            trace: {
              tags: expect.arrayContaining(["dev", "staging"]),
              userId: "user-name",
            },
          });
        }
      });

      describe("should Filter scores by queueId", () => {
        describe("queueId filtering", () => {
          let queueId: string;
          let queueTraceId: string;
          let queueGenerationId: string;
          let queueAuth: string;

          beforeEach(async () => {
            const { projectId, auth } = await createOrgProjectAndApiKey();
            queueAuth = auth;
            queueId = v4();
            queueTraceId = v4();
            queueGenerationId = v4();

            await Promise.all([
              createTracesCh([
                createTrace({ id: queueTraceId, project_id: projectId }),
              ]),
              createObservationsCh([
                createObservation({
                  id: queueGenerationId,
                  project_id: projectId,
                  type: "GENERATION",
                }),
              ]),
            ]);

            const score = createTraceScore({
              id: v4(),
              project_id: projectId,
              trace_id: queueTraceId,
              name: "score-name",
              value: 100.5,
              source: "ANNOTATION",
              comment: "comment",
              observation_id: queueGenerationId,
              queue_id: queueId,
            });
            const score2 = createTraceScore({
              id: v4(),
              project_id: projectId,
              trace_id: queueTraceId,
              name: "score-name",
              value: 75.0,
              source: "ANNOTATION",
              comment: "comment",
              observation_id: queueGenerationId,
              queue_id: queueId,
            });

            await createScoresCh([score, score2]);
          });

          it("get all scores for queueId", async () => {
            const getAllScore = await makeZodVerifiedAPICall(
              GetScoresResponseV1,
              "GET",
              `/api/public/scores?queueId=${queueId}`,
              undefined,
              queueAuth,
            );
            expect(getAllScore.status).toBe(200);
            expect(getAllScore.body.meta).toMatchObject({
              page: 1,
              limit: 50,
              totalItems: 2,
              totalPages: 1,
            });
            for (const val of getAllScore.body.data) {
              expect(val).toMatchObject({
                traceId: queueTraceId,
                observationId: queueGenerationId,
                queueId: queueId,
                source: "ANNOTATION",
              });
            }
          });
        });
      });

      describe("should use score operators correctly", () => {
        it("test only operator", async () => {
          const getScore = await makeZodVerifiedAPICall(
            GetScoresResponseV1,
            "GET",
            `/api/public/scores?${queryUserName}&operator=<`,
            undefined,
            authentication,
          );
          expect(getScore.status).toBe(200);
          expect(getScore.body.meta).toMatchObject({
            page: 1,
            limit: 50,
            totalItems: 3,
            totalPages: 1,
          });
        });

        it("test only value", async () => {
          const getScore = await makeZodVerifiedAPICall(
            GetScoresResponseV1,
            "GET",
            `/api/public/scores?${queryUserName}&value=0.8`,
            undefined,
            authentication,
          );
          expect(getScore.status).toBe(200);
          expect(getScore.body.meta).toMatchObject({
            page: 1,
            limit: 50,
            totalItems: 3,
            totalPages: 1,
          });
        });

        it("test operator <", async () => {
          const getScore = await makeZodVerifiedAPICall(
            GetScoresResponseV1,
            "GET",
            `/api/public/scores?${queryUserName}&operator=<&value=50`,
            undefined,
            authentication,
          );
          expect(getScore.status).toBe(200);
          expect(getScore.body.meta).toMatchObject({
            page: 1,
            limit: 50,
            totalItems: 1,
            totalPages: 1,
          });
          expect(getScore.body.data).toMatchObject([
            {
              id: scoreId_1,
              name: scoreName,
              value: 10.5,
            },
          ]);
        });

        it("test operator >", async () => {
          const getScore = await makeZodVerifiedAPICall(
            GetScoresResponseV1,
            "GET",
            `/api/public/scores?${queryUserName}&operator=>&value=100`,
            undefined,
            authentication,
          );
          expect(getScore.status).toBe(200);
          expect(getScore.body.meta).toMatchObject({
            page: 1,
            limit: 50,
            totalItems: 1,
            totalPages: 1,
          });
          expect(getScore.body.data).toMatchObject([
            {
              id: scoreId_3,
              name: scoreName,
              value: 100.8,
            },
          ]);
        });

        it("test operator <=", async () => {
          const getScore = await makeZodVerifiedAPICall(
            GetScoresResponseV1,
            "GET",
            `/api/public/scores?${queryUserName}&operator=<=&value=50.5`,
            undefined,
            authentication,
          );
          expect(getScore.status).toBe(200);
          expect(getScore.body.meta).toMatchObject({
            page: 1,
            limit: 50,
            totalItems: 2,
            totalPages: 1,
          });
          expect(getScore.body.data).toEqual(
            expect.arrayContaining([
              expect.objectContaining({
                id: scoreId_2,
                name: scoreName,
                value: 50.5,
              }),
              expect.objectContaining({
                id: scoreId_1,
                name: scoreName,
                value: 10.5,
              }),
            ]),
          );
        });

        it("test operator >=", async () => {
          const getScore = await makeZodVerifiedAPICall(
            GetScoresResponseV1,
            "GET",
            `/api/public/scores?${queryUserName}&operator=>=&value=50.5`,
            undefined,
            authentication,
          );
          expect(getScore.status).toBe(200);
          expect(getScore.body.meta).toMatchObject({
            page: 1,
            limit: 50,
            totalItems: 2,
            totalPages: 1,
          });
          expect(getScore.body.data).toEqual(
            expect.arrayContaining([
              expect.objectContaining({
                id: scoreId_3,
                name: scoreName,
                value: 100.8,
              }),
              expect.objectContaining({
                id: scoreId_2,
                name: scoreName,
                value: 50.5,
              }),
            ]),
          );
        });

        it("test operator !=", async () => {
          const getScore = await makeZodVerifiedAPICall(
            GetScoresResponseV1,
            "GET",
            `/api/public/scores?${queryUserName}&operator=!=&value=50.5`,
            undefined,
            authentication,
          );
          expect(getScore.status).toBe(200);
          expect(getScore.body.meta).toMatchObject({
            page: 1,
            limit: 50,
            totalItems: 2,
            totalPages: 1,
          });
          expect(getScore.body.data).toEqual(
            expect.arrayContaining([
              expect.objectContaining({
                id: scoreId_3,
                name: scoreName,
                value: 100.8,
              }),
              expect.objectContaining({
                id: scoreId_1,
                name: scoreName,
                value: 10.5,
              }),
            ]),
          );
        });

        it("test operator =", async () => {
          const getScore = await makeZodVerifiedAPICall(
            GetScoresResponseV1,
            "GET",
            `/api/public/scores?${queryUserName}&operator==&value=50.5`,
            undefined,
            authentication,
          );
          expect(getScore.status).toBe(200);
          expect(getScore.body.meta).toMatchObject({
            page: 1,
            limit: 50,
            totalItems: 1,
            totalPages: 1,
          });
          expect(getScore.body.data).toMatchObject([
            {
              id: scoreId_2,
              name: scoreName,
              value: 50.5,
            },
          ]);
        });

        it("test invalid operator", async () => {
          try {
            await makeZodVerifiedAPICall(
              z.object({
                message: z.string(),
                error: z.array(z.object({})),
              }),
              "GET",
              `/api/public/scores?${queryUserName}&operator=op&value=50.5`,
              undefined,
              authentication,
            );
          } catch (error) {
            const message = (error as Error).message;
            expect(message).toContain("returned status 400");
            expect(message).toContain('"message":"Invalid request data');
            expect(message).toContain(
              `\"error\":[{\"code\":\"invalid_value\",\"values\":[\"<\",\">\",\"<=\",\">=\",\"!=\",\"=\"],\"path\":[\"operator\"],\"message\":\"Invalid option: expected one of \\\"<\\\"|\\\">\\\"|\\\"<=\\\"|\\\">=\\\"|\\\"!=\\\"|\\\"=\\\"\"}]`,
            );
          }
        });

        it("test invalid value", async () => {
          try {
            await makeZodVerifiedAPICall(
              z.object({
                message: z.string(),
                error: z.array(z.object({})),
              }),
              "GET",
              `/api/public/scores?${queryUserName}&operator=<&value=myvalue`,
              undefined,
              authentication,
            );
          } catch (error) {
            const message = (error as Error).message;
            expect(message).toContain("returned status 400");
            expect(message).toContain('"message":"Invalid request data');
            expect(message).toContain(
              '"error":[{"expected":"number","code":"invalid_type","received":"NaN","path":["value"],"message":"Invalid input: expected number, received NaN"}]',
            );
          }
        });

        // Regression tests for #8630: the value operator must not override
        // the fixed >= / < operators of the fromTimestamp/toTimestamp filters.
        describe("operator combined with timestamp window", () => {
          const fromTimestamp = new Date(
            Date.now() - 24 * 60 * 60 * 1000,
          ).toISOString();
          const toTimestamp = new Date(
            Date.now() + 24 * 60 * 60 * 1000,
          ).toISOString();
          const timestampWindow = `fromTimestamp=${fromTimestamp}&toTimestamp=${toTimestamp}`;

          it("test operator > with timestamp window", async () => {
            const getScore = await makeZodVerifiedAPICall(
              GetScoresResponseV1,
              "GET",
              `/api/public/scores?${queryUserName}&operator=>&value=100&${timestampWindow}`,
              undefined,
              authentication,
            );
            expect(getScore.status).toBe(200);
            expect(getScore.body.meta).toMatchObject({
              page: 1,
              limit: 50,
              totalItems: 1,
              totalPages: 1,
            });
            expect(getScore.body.data).toMatchObject([
              {
                id: scoreId_3,
                name: scoreName,
                value: 100.8,
              },
            ]);
          });

          it("test operator < with timestamp window", async () => {
            const getScore = await makeZodVerifiedAPICall(
              GetScoresResponseV1,
              "GET",
              `/api/public/scores?${queryUserName}&operator=<&value=50&${timestampWindow}`,
              undefined,
              authentication,
            );
            expect(getScore.status).toBe(200);
            expect(getScore.body.meta).toMatchObject({
              page: 1,
              limit: 50,
              totalItems: 1,
              totalPages: 1,
            });
            expect(getScore.body.data).toMatchObject([
              {
                id: scoreId_1,
                name: scoreName,
                value: 10.5,
              },
            ]);
          });
        });
      });

      it("should filter scores by score IDs", async () => {
        const getScore = await makeZodVerifiedAPICall(
          GetScoresResponseV1,
          "GET",
          `/api/public/scores?scoreIds=${scoreId_1},${scoreId_2}`,
          undefined,
          authentication,
        );
        expect(getScore.status).toBe(200);
        expect(getScore.body.meta).toMatchObject({
          page: 1,
          limit: 50,
          totalItems: 2,
          totalPages: 1,
        });
        expect(getScore.body.data).toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              id: scoreId_2,
              name: scoreName,
              value: 50.5,
            }),
            expect.objectContaining({
              id: scoreId_1,
              name: scoreName,
              value: 10.5,
            }),
          ]),
        );
      });

      it("should reject session ID filtering", async () => {
        try {
          await makeAPICall(
            "GET",
            `/api/public/scores?sessionId=${sessionId}`,
            undefined,
            authentication,
          );
        } catch (error) {
          expect((error as Error).message).toContain(
            "API call did not return 200, returned status 400",
          );
        }
      });

      it("should reject dataset run ID filtering", async () => {
        try {
          await makeAPICall(
            "GET",
            `/api/public/scores?datasetRunId=${datasetRunId}`,
            undefined,
            authentication,
          );
        } catch (error) {
          expect((error as Error).message).toContain(
            "API call did not return 200, returned status 400",
          );
        }
      });

      it("should reject trace ID filtering", async () => {
        try {
          await makeAPICall(
            "GET",
            `/api/public/scores?traceId=${traceId}`,
            undefined,
            authentication,
          );
        } catch (error) {
          expect((error as Error).message).toContain(
            "API call did not return 200, returned status 400",
          );
        }
      });

      it("should reject CORRECTION data type filtering", async () => {
        try {
          await makeAPICall(
            "GET",
            `/api/public/scores?dataType=CORRECTION`,
            undefined,
            authentication,
          );
        } catch (error) {
          expect((error as Error).message).toContain(
            "API call did not return 200, returned status 400",
          );
        }
      });

      it("should exclude CORRECTION scores from list when no dataType filter is provided", async () => {
        const { projectId, auth } = await createOrgProjectAndApiKey();
        const traceId = v4();

        const trace = createTrace({
          id: traceId,
          project_id: projectId,
        });
        await createTracesCh([trace]);

        // Create a NUMERIC score (should be returned)
        const numericScoreId = v4();
        const numericScore = createTraceScore({
          id: numericScoreId,
          project_id: projectId,
          trace_id: traceId,
          name: "numeric-score",
          value: 95.5,
          source: "API",
          data_type: "NUMERIC" as const,
        });

        // Create a CORRECTION score (should NOT be returned)
        const correctionScoreId = v4();
        const correctionScore = createTraceScore({
          id: correctionScoreId,
          project_id: projectId,
          trace_id: traceId,
          name: "correction-score",
          value: 0,
          source: "ANNOTATION",
          data_type: "CORRECTION" as const,
          string_value: null,
          long_string_value: "This is a correction",
        });

        await createScoresCh([numericScore, correctionScore]);

        // Wait for scores to be available
        // Note: getScoresByIds only returns aggregatable scores, so we only check for the NUMERIC score
        await waitForExpect(async () => {
          const checkScores = await getScoresByIds(projectId, [numericScoreId]);
          expect(checkScores).toHaveLength(1);
        });

        // Fetch all scores without filter - should only get NUMERIC
        const response = await makeZodVerifiedAPICall(
          GetScoresResponseV1,
          "GET",
          `/api/public/scores?page=1&limit=10`,
          undefined,
          auth,
        );

        expect(response.status).toBe(200);
        expect(response.body.data).toHaveLength(1);
        expect(response.body.data[0].id).toBe(numericScoreId);
        expect(response.body.data[0].dataType).toBe("NUMERIC");
        expect(response.body.meta.totalItems).toBe(1);

        // Verify CORRECTION score is NOT in the results
        const correctionInResults = response.body.data.find(
          (s) => s.id === correctionScoreId,
        );
        expect(correctionInResults).toBeUndefined();
      });

      it("should not return CORRECTION score when fetching by ID", async () => {
        const { projectId, auth } = await createOrgProjectAndApiKey();
        const traceId = v4();

        const trace = createTrace({
          id: traceId,
          project_id: projectId,
        });
        await createTracesCh([trace]);

        // Create a CORRECTION score
        const correctionScoreId = v4();
        const correctionScore = createTraceScore({
          id: correctionScoreId,
          project_id: projectId,
          trace_id: traceId,
          name: "correction-score",
          value: 0,
          source: "ANNOTATION",
          data_type: "CORRECTION" as const,
          string_value: null,
          long_string_value: "This is a correction",
        });
        await createScoresCh([correctionScore]);

        // Wait for score to be available
        await waitForExpect(async () => {
          const checkScore = await getScoresByIds(projectId, [
            correctionScoreId,
          ]);
          expect(checkScore).toHaveLength(0);
        });

        // Try to fetch by ID - should return 404 since v1 doesn't support CORRECTION
        const response = await makeAPICall(
          "GET",
          `/api/public/scores/${correctionScoreId}`,
          undefined,
          auth,
        );
        expect(response.status).toBe(404);
      });
    });
  });

  describe("Bearer auth (public key only)", () => {
    it("should create a score via POST /api/public/scores with Bearer public key", async () => {
      const { projectId, publicKey } = await createOrgProjectAndApiKey();
      const traceId = v4();
      const trace = createTrace({ id: traceId, project_id: projectId });
      await createTracesCh([trace]);

      const scoreId = v4();
      const response = await makeAPICall(
        "POST",
        "/api/public/scores",
        {
          id: scoreId,
          traceId,
          name: "feedback",
          value: 1,
        },
        `Bearer ${publicKey}`,
      );

      expect(response.status).toBe(200);
      expect(response.body).toHaveProperty("id", scoreId);

      await waitForExpect(async () => {
        const score = await getScoreById({ projectId, scoreId });
        expect(score).toBeDefined();
        expect(score!.id).toBe(scoreId);
        expect(score!.traceId).toBe(traceId);
        expect(score!.name).toBe("feedback");
        expect(score!.value).toBe(1);
      });
    });

    it("should reject GET /api/public/scores with Bearer public key", async () => {
      const { publicKey } = await createOrgProjectAndApiKey();

      const response = await makeAPICall(
        "GET",
        "/api/public/scores",
        undefined,
        `Bearer ${publicKey}`,
      );

      expect(response.status).toBe(403);
    });

    it("should reject GET /api/public/scores/:scoreId with Bearer public key", async () => {
      const { publicKey } = await createOrgProjectAndApiKey();

      const response = await makeAPICall(
        "GET",
        `/api/public/scores/${v4()}`,
        undefined,
        `Bearer ${publicKey}`,
      );

      expect(response.status).toBe(403);
    });

    it("should reject DELETE /api/public/scores/:scoreId with Bearer public key", async () => {
      const { publicKey } = await createOrgProjectAndApiKey();

      const response = await makeAPICall(
        "DELETE",
        `/api/public/scores/${v4()}`,
        undefined,
        `Bearer ${publicKey}`,
      );

      expect(response.status).toBe(403);
    });

    it("should reject POST /api/public/scores with invalid Bearer token", async () => {
      const response = await makeAPICall(
        "POST",
        "/api/public/scores",
        {
          traceId: v4(),
          name: "feedback",
          value: 1,
        },
        `Bearer pk-invalid-key-that-does-not-exist`,
      );

      expect(response.status).toBe(401);
    });

    it("should reject Bearer public key on non-scores endpoints", async () => {
      const { publicKey } = await createOrgProjectAndApiKey();

      const [tracesRes, observationsRes, sessionsRes] = await Promise.all([
        makeAPICall(
          "GET",
          "/api/public/traces",
          undefined,
          `Bearer ${publicKey}`,
        ),
        makeAPICall(
          "GET",
          "/api/public/observations",
          undefined,
          `Bearer ${publicKey}`,
        ),
        makeAPICall(
          "GET",
          "/api/public/sessions",
          undefined,
          `Bearer ${publicKey}`,
        ),
      ]);

      expect(tracesRes.status).toBe(403);
      expect(observationsRes.status).toBe(403);
      expect(sessionsRes.status).toBe(403);
    });
  });

  describe("POST /api/public/scores source field", () => {
    it("persists SDK attribution for POST /api/public/scores", async () => {
      const { projectId, auth, publicKey } = await createOrgProjectAndApiKey();
      const traceId = v4();
      await createTracesCh([
        createTrace({ id: traceId, project_id: projectId }),
      ]);

      const scoreId = v4();
      const response = await makeAPICall(
        "POST",
        "/api/public/scores",
        { id: scoreId, traceId, name: "feedback", value: 1 },
        auth,
        {
          "x-langfuse-sdk-name": "python",
          "x-langfuse-sdk-version": "3.4.0",
        },
      );

      expect(response.status).toBe(200);

      await waitForExpect(async () => {
        const score = await getScoreById({ projectId, scoreId });
        expect(score).toBeDefined();
        expect(score!.id).toBe(scoreId);

        expect(await getScoreIngestionAttribution(projectId, scoreId)).toEqual({
          ingestion_api_key: publicKey,
          ingestion_sdk_name: "python",
          ingestion_sdk_version: "3.4.0",
        });
      }, 15_000);
    }, 20_000);

    it("defaults source to API when omitted", async () => {
      const { projectId, auth } = await createOrgProjectAndApiKey();
      const traceId = v4();
      await createTracesCh([
        createTrace({ id: traceId, project_id: projectId }),
      ]);

      const scoreId = v4();
      const response = await makeAPICall(
        "POST",
        "/api/public/scores",
        { id: scoreId, traceId, name: "feedback", value: 1 },
        auth,
      );

      expect(response.status).toBe(200);

      await waitForExpect(async () => {
        const score = await getScoreById({ projectId, scoreId });
        expect(score).toBeDefined();
        expect(score!.source).toBe("API");
      });
    }, 15000);

    it("rejects source=EVAL (reserved for internal evaluator outputs)", async () => {
      const { projectId, auth } = await createOrgProjectAndApiKey();
      const traceId = v4();
      await createTracesCh([
        createTrace({ id: traceId, project_id: projectId }),
      ]);

      const response = await makeAPICall(
        "POST",
        "/api/public/scores",
        {
          id: v4(),
          traceId,
          name: "llm-judge",
          value: 0.8,
          source: "EVAL",
        },
        auth,
      );

      expect(response.status).toBe(400);
    });

    it("accepts source=ANNOTATION with a matching configId", async () => {
      const { projectId, auth } = await createOrgProjectAndApiKey();
      const configId = v4();
      await prisma.scoreConfig.create({
        data: {
          id: configId,
          name: "helpfulness",
          dataType: "NUMERIC",
          maxValue: 1,
          projectId,
        },
      });

      const traceId = v4();
      await createTracesCh([
        createTrace({ id: traceId, project_id: projectId }),
      ]);

      const scoreId = v4();
      const response = await makeAPICall(
        "POST",
        "/api/public/scores",
        {
          id: scoreId,
          traceId,
          name: "helpfulness",
          value: 0.9,
          dataType: "NUMERIC",
          configId,
          source: "ANNOTATION",
        },
        auth,
      );

      expect(response.status).toBe(200);

      await waitForExpect(async () => {
        const score = await getScoreById({ projectId, scoreId });
        expect(score).toBeDefined();
        expect(score!.source).toBe("ANNOTATION");
        expect(score!.configId).toBe(configId);
        expect(score!.authorUserId).toBeNull();
      });
    }, 15000);

    it("rejects source=ANNOTATION without a configId", async () => {
      const { projectId, auth } = await createOrgProjectAndApiKey();
      const traceId = v4();
      await createTracesCh([
        createTrace({ id: traceId, project_id: projectId }),
      ]);

      const response = await makeAPICall(
        "POST",
        "/api/public/scores",
        {
          id: v4(),
          traceId,
          name: "helpfulness",
          value: 0.9,
          dataType: "NUMERIC",
          source: "ANNOTATION",
        },
        auth,
      );

      expect(response.status).toBe(400);
    });

    it("accepts source=ANNOTATION for CORRECTION scores without a configId", async () => {
      const { projectId, auth } = await createOrgProjectAndApiKey();
      const traceId = v4();
      await createTracesCh([
        createTrace({ id: traceId, project_id: projectId }),
      ]);

      const scoreId = v4();
      const response = await makeAPICall(
        "POST",
        "/api/public/scores",
        {
          id: scoreId,
          traceId,
          name: "output",
          value: "The corrected output",
          dataType: "CORRECTION",
          source: "ANNOTATION",
        },
        auth,
      );

      expect(response.status).toBe(200);

      await waitForExpect(
        async () => {
          const score = await getScoreById({ projectId, scoreId });
          expect(score).toBeDefined();
          expect(score!.source).toBe("ANNOTATION");
          expect(score!.dataType).toBe("CORRECTION");
        },
        10000,
        500,
      );
    }, 15000);
  });
});
