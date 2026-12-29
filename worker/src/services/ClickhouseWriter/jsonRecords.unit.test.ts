import { describe, expect, it } from "vitest";
import { truncateOversizedRecord } from "./jsonRecords";
import { TableName } from "./types";

describe("truncateOversizedRecord", () => {
  it("preserves a __proto__ metadata key", () => {
    const record = truncateOversizedRecord(TableName.Traces, {
      id: "record-id",
      project_id: "project-id",
      metadata: JSON.parse('{\"__proto__\":\"keep\",\"other\":\"value\"}'),
    } as never);

    expect(Object.entries(record.metadata ?? {})).toContainEqual([
      "__proto__",
      "keep",
    ]);
    expect(Object.entries(record.metadata ?? {})).toContainEqual([
      "other",
      "value",
    ]);
  });
});
