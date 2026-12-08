import { describe, expect, it } from "vitest";
import { BatchExportFileFormat } from "../../../features/batchExport/types";
import { buildEventsBatchExportFormattedQuery } from "./events-batch-export-format";

const build = (scoreNames: string[], fileFormat: BatchExportFileFormat) =>
  buildEventsBatchExportFormattedQuery({
    query: "SELECT 1",
    params: { p1: "project" },
    scoreNames,
    fileFormat,
  });

/** The output column names of the projection, in order. */
const columnNames = (query: string) =>
  [...query.matchAll(/ AS (`(?:[^`\\]|\\.)*`)(?=,\n| *\nFROM)/g)].map(
    (match) => match[1],
  );

describe("buildEventsBatchExportFormattedQuery", () => {
  it("places score columns like the JS path and quotes their names", () => {
    const { query, params } = build(
      [
        "quality",
        "release",
        "we`ird\\name",
        "comments",
        "quality",
        "",
        "__lf_r",
      ],
      BatchExportFileFormat.CSV,
    );

    const names = columnNames(query);
    // A score named like a fixed column takes that column's slot.
    expect(names.indexOf("`release`")).toBe(29);
    expect(query).toContain(
      "__lf_r.__scores[{exportScoreName1: String}] AS `release`",
    );
    // `comments` takes the JS path's comments slot, before other scores.
    expect(names.slice(-3)).toEqual([
      "`comments`",
      "`quality`",
      "`we\\`ird\\\\name`",
    ]);
    // Duplicates, empty names and relation names get no column.
    expect(names.filter((name) => name === "`quality`")).toHaveLength(1);
    expect(names).toHaveLength(34);
    expect(params).toEqual({
      p1: "project",
      exportScoreName0: "quality",
      exportScoreName1: "release",
      exportScoreName2: "we`ird\\name",
      exportScoreName3: "comments",
    });
    expect(query).toMatchSnapshot();
  });

  it("drops only score names equal to a relation name, not every `__lf_` name", () => {
    const { query, params } = build(
      ["__lf_quality", "__lf_r", "__lf_e"],
      BatchExportFileFormat.JSONL,
    );

    expect(columnNames(query).slice(-1)).toEqual(["`__lf_quality`"]);
    expect(columnNames(query)).toHaveLength(32);
    expect(params).toEqual({ p1: "project", exportScoreName0: "__lf_quality" });
  });

  it.each([
    {
      fileFormat: BatchExportFileFormat.CSV,
      format: "CSVWithNames",
      jsonArray: undefined,
      tagsSql: "toJSONString(__lf_r.tags) AS `tags`",
    },
    {
      fileFormat: BatchExportFileFormat.JSON,
      format: "JSONEachRow",
      jsonArray: 1,
      tagsSql: "__lf_r.tags AS `tags`",
    },
    {
      fileFormat: BatchExportFileFormat.JSONL,
      format: "JSONEachRow",
      jsonArray: 0,
      tagsSql: "__lf_r.tags AS `tags`",
    },
  ])(
    "writes $fileFormat as $format",
    ({ fileFormat, format, jsonArray, tagsSql }) => {
      const result = build([], fileFormat);

      expect(result.format).toBe(format);
      expect(result.clickhouseSettings.output_format_json_array_of_rows).toBe(
        jsonArray,
      );
      expect(
        "format_csv_null_representation" in result.clickhouseSettings,
      ).toBe(fileFormat === BatchExportFileFormat.CSV);
      expect(result.query).toContain(tagsSql);
    },
  );
});
