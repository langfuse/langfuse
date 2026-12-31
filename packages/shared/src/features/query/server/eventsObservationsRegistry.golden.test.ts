// Runs v2 observations registry expressions on local ClickHouse and pins the
// values they return. The pure checks live in eventsObservationsRegistry.test.ts.

import { expect, it } from "vitest";
import { expressionBuilder } from "kysely";

import { renderClickhouseExpression } from "../../../server/query-ast/compile";
import { getClickhouseKysely } from "../../../server/query-ast/dialect";
import {
  describeGolden,
  executeClickhouseLocal,
} from "../../../server/repositories/__tests__/goldenHarness";
import { EVENTS_OBSERVATIONS_DIMENSIONS } from "./eventsObservationsRegistry";

describeGolden("v2 observations registry values", { needs: "local" }, () => {
  // One observation: a repeated skill, a skill without a version, and the
  // same path loaded from two skills.
  it(
    "labels skill versions and loaded files once per observation",
    { timeout: 30_000 },
    () => {
      const eb = expressionBuilder(
        getClickhouseKysely().selectFrom("events_truncated as e"),
      );
      const sqlOf = (name: "skillVersionsAvailable" | "skillFilesLoaded") =>
        renderClickhouseExpression(
          EVENTS_OBSERVATIONS_DIMENSIONS[name].expression(eb),
        );
      const observation = `SELECT
        CAST([(NULL, 3, 'refund'), (NULL, NULL, 'notes'), (NULL, 3, 'refund')],
          'Array(Tuple(langfuseSkillId Nullable(String), skillVersion Nullable(UInt32), skillName String))') AS skills_available,
        CAST([(NULL, NULL, 'refund', 'SKILL.md'), (NULL, NULL, 'notes', 'SKILL.md'), (NULL, NULL, 'refund', 'SKILL.md')],
          'Array(Tuple(langfuseSkillId Nullable(String), skillVersion Nullable(UInt32), skillName String, filePath String))') AS skills_resource_loaded`;
      const row = executeClickhouseLocal(
        `SELECT ${sqlOf("skillVersionsAvailable")}, ${sqlOf("skillFilesLoaded")} FROM (${observation}) AS e FORMAT JSONCompactEachRow`,
      );
      expect(JSON.parse(row)).toEqual([
        ["refund@3", "notes"],
        ["refund/SKILL.md", "notes/SKILL.md"],
      ]);
    },
  );
});
