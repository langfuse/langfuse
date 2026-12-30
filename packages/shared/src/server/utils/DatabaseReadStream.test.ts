import { describe, expect, it } from "vitest";
import { DatabaseReadStream } from "./DatabaseReadStream";

const ROWS = Array.from({ length: 20 }, (_, index) => index);

const readAll = async (stream: DatabaseReadStream<number>) => {
  const rows: number[] = [];
  for await (const row of stream) rows.push(row);
  return rows;
};

describe("DatabaseReadStream", () => {
  it("stops at maxRecords when the page size does not divide it", async () => {
    const stream = new DatabaseReadStream<number>(
      async (pageSize, offset) => ROWS.slice(offset, offset + pageSize),
      3,
      10,
    );

    expect(await readAll(stream)).toEqual(ROWS.slice(0, 10));
  });
});
