import { describe, expect, it } from "vitest";
import { BatchExportFileFormat } from "../../../features/batchExport/types";
import { buildEventsBatchExportFormattedQuery } from "./events-batch-export-format";

const build = (scoreNames: string[], fileFormat: BatchExportFileFormat) =>
  buildEventsBatchExportFormattedQuery({
    projectId: "project",
    filter: [],
    rowLimit: 10,
    scoreNames,
    fileFormat,
  });

/**
 * The root select's items, in order: the text between the leading `select `
 * and the first `from` outside parentheses and backticks, split at the commas
 * there.
 */
const rootSelectItems = (query: string): string[] => {
  const items: string[] = [];
  let depth = 0;
  let quoted = false;
  let start = "select ".length;
  for (let i = start; i < query.length; i++) {
    const char = query[i];
    if (quoted) {
      if (char === "\\") i++;
      else if (char === "`") quoted = false;
    } else if (char === "`") quoted = true;
    else if (char === "(") depth++;
    else if (char === ")") depth--;
    else if (depth === 0 && char === ",") {
      items.push(query.slice(start, i).trim());
      start = i + 1;
    } else if (depth === 0 && query.startsWith(" from ", i)) {
      items.push(query.slice(start, i).trim());
      return items;
    }
  }
  throw new Error("no root from");
};

/** The output column names of the root select, as written in the SQL. */
const columnNames = (query: string) =>
  rootSelectItems(query).map((item) => {
    const alias = / as (\S+|`.*`)$/.exec(item)?.[1];
    if (alias === undefined) throw new Error(`no alias in ${item}`);
    return alias;
  });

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
        "a\0b",
        "__lf_r",
      ],
      BatchExportFileFormat.CSV,
    );

    const names = columnNames(query);
    // A score named like a fixed column takes that column's slot.
    expect(names.indexOf("release")).toBe(29);
    expect(rootSelectItems(query)[29]).toMatch(
      /^__lf_r\.__scores\[\{p\d+:String\}\] as release$/,
    );
    // `comments` takes the JS path's comments slot, before other scores;
    // only the non-plain name is quoted.
    expect(names.slice(-3)).toEqual([
      "comments",
      "quality",
      "`we\\`ird\\\\name`",
    ]);
    // Duplicates, empty names, NUL names and relation names get no column.
    expect(names.filter((name) => name === "quality")).toHaveLength(1);
    expect(names).toHaveLength(34);
    const bound = Object.values(params);
    expect(bound).toEqual(
      expect.arrayContaining([
        "quality",
        "release",
        "we`ird\\name",
        "comments",
      ]),
    );
    expect(bound).not.toContain("__lf_r");
    expect(bound).not.toContain("");
    expect(bound).not.toContain("a\0b");
  });

  it("drops only score names equal to a relation name, not every `__lf_` name", () => {
    const { query, params } = build(
      ["__lf_quality", "__lf_r", "__lf_e"],
      BatchExportFileFormat.JSONL,
    );

    expect(columnNames(query).slice(-1)).toEqual(["__lf_quality"]);
    expect(columnNames(query)).toHaveLength(32);
    expect(Object.values(params)).toContain("__lf_quality");
    expect(Object.values(params)).not.toContain("__lf_r");
    expect(Object.values(params)).not.toContain("__lf_e");
  });

  it.each([
    {
      fileFormat: BatchExportFileFormat.CSV,
      format: "CSVWithNames",
      jsonArray: undefined,
      tagsSql: "toJSONString(__lf_r.tags) as tags",
    },
    {
      fileFormat: BatchExportFileFormat.JSON,
      format: "JSONEachRow",
      jsonArray: 1,
      tagsSql: "__lf_r.tags as tags",
    },
    {
      fileFormat: BatchExportFileFormat.JSONL,
      format: "JSONEachRow",
      jsonArray: 0,
      tagsSql: "__lf_r.tags as tags",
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
      expect(rootSelectItems(result.query)).toContain(tagsSql);
    },
  );

  it("neutralizes formula prefixes in string columns and score headers only for CSV exports", () => {
    const csvResult = build(["=CMD|'/C calc'!A0"], BatchExportFileFormat.CSV);
    const jsonResult = build(["=CMD|'/C calc'!A0"], BatchExportFileFormat.JSON);
    const csvSelect = rootSelectItems(csvResult.query);
    const jsonSelect = rootSelectItems(jsonResult.query);

    expect(Object.values(csvResult.params)).toContainEqual([
      "=",
      "+",
      "-",
      "@",
      "\t",
      "\r",
    ]);
    expect(csvSelect.join("\n")).toMatch(
      /leftUTF8\(ifNull\(__lf_r\.input, ''\), 1\).*as input/,
    );
    expect(csvSelect.join("\n")).toMatch(
      /leftUTF8\(ifNull\(nullIf\(__lf_r\.trace_name, ''\), ''\), 1\).*as traceName/,
    );
    expect(csvSelect.join("\n")).toContain("as `'=CMD|'/C calc'!A0`");
    expect(csvSelect.find((item) => item.endsWith(" as latencyMs"))).toBe(
      "__lf_r.latency as latencyMs",
    );
    expect(csvSelect.find((item) => item.endsWith(" as usageDetails"))).toBe(
      "toJSONString(__lf_r.usage_details) as usageDetails",
    );

    expect(jsonSelect.join("\n")).not.toContain("leftUTF8(");
    expect(jsonSelect.join("\n")).toContain("as `=CMD|'/C calc'!A0`");
  });
});
