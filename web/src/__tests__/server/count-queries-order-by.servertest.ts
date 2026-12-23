import { v4 } from "uuid";
import {
  getObservationsCountFromEventsTable,
  getObservationsCountsFromEventsTable,
  getScoresUiCount,
  getSessionsTableCount,
  getSessionsTableCountFromEvents,
} from "@langfuse/shared/src/server";

// ClickHouse rejects `SELECT count(*) ... ORDER BY <raw column>`, so count
// queries must ignore the sort and page a table request carries.
describe("count queries with a table sort", () => {
  const page = { limit: 50, offset: 0, page: 0 };

  it.each([
    [
      "scores",
      (projectId: string) =>
        getScoresUiCount({
          projectId,
          filter: [],
          orderBy: { column: "timestamp", order: "DESC" },
          ...page,
        }),
    ],
    [
      "events",
      (projectId: string) =>
        getObservationsCountFromEventsTable({
          projectId,
          filter: [],
          orderBy: { column: "startTime", order: "DESC" },
          ...page,
        }),
    ],
    [
      "events with unique traces",
      (projectId: string) =>
        getObservationsCountsFromEventsTable({
          projectId,
          filter: [],
          orderBy: { column: "startTime", order: "DESC" },
          ...page,
        }).then((counts) => counts.totalCount),
    ],
    [
      "sessions",
      (projectId: string) =>
        getSessionsTableCount({
          projectId,
          filter: [],
          orderBy: { column: "createdAt", order: "DESC" },
          ...page,
        }),
    ],
    [
      "sessions from events",
      (projectId: string) =>
        getSessionsTableCountFromEvents({
          projectId,
          filter: [],
          orderBy: { column: "createdAt", order: "DESC" },
          ...page,
        }),
    ],
  ])("%s count ignores orderBy and paging", async (_, count) => {
    await expect(count(v4())).resolves.toBe(0);
  });
});
