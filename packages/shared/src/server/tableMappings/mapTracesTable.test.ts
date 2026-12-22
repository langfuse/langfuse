import { describe, expect, it } from "vitest";

import { createFilterFromFilterState } from "../queries/clickhouse-sql/factory";
import { tracesTableUiColumnDefinitions } from "./mapTracesTable";

const nullSql = (column: string) => {
  const [filter] = createFilterFromFilterState(
    [{ column, type: "null", operator: "is null", value: "" }],
    tracesTableUiColumnDefinitions,
  );
  return filter.apply().query;
};

describe("traces null filters", () => {
  it("matches a missing name, and other strings stored as both '' and NULL, as empty or null", () => {
    expect(nullSql("name")).toBe("(t.name = '' OR t.name IS NULL)");
    expect(nullSql("traceName")).toBe("(t.name = '' OR t.name IS NULL)");
    expect(nullSql("userId")).toBe("(t.user_id = '' OR t.user_id IS NULL)");
    expect(nullSql("sessionId")).toBe(
      "(t.session_id = '' OR t.session_id IS NULL)",
    );
    expect(nullSql("version")).toBe("(t.version = '' OR t.version IS NULL)");
    expect(nullSql("release")).toBe("(t.release = '' OR t.release IS NULL)");
    // environment is a non-null String defaulting to "default", not a missing value.
    expect(nullSql("environment")).toBe("t.environment is null");
  });

  it("keeps empty strings in does not contain and none of", () => {
    const [excluded] = createFilterFromFilterState(
      [
        {
          column: "name",
          type: "string",
          operator: "does not contain",
          value: "x",
        },
      ],
      tracesTableUiColumnDefinitions,
    );
    const excludedSql = excluded.apply().query;
    expect(excludedSql).toContain("position(t.name,");
    expect(excludedSql).not.toContain("!= ''");

    const [noneOf] = createFilterFromFilterState(
      [
        {
          column: "userId",
          type: "stringOptions",
          operator: "none of",
          value: ["someone"],
        },
      ],
      tracesTableUiColumnDefinitions,
    );
    const noneOfSql = noneOf.apply().query;
    expect(noneOfSql).toContain("t.user_id NOT IN");
    expect(noneOfSql).not.toContain("!= ''");
  });
});
