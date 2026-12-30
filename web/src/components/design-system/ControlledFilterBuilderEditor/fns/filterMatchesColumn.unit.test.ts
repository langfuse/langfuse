import { describe, expect, it } from "vitest";

import { filterMatchesColumn } from "./filterMatchesColumn.pure";

const user = {
  id: "userId",
  name: "User ID",
  type: "string",
  nullable: true,
  aliases: ["User"],
};

describe("filterMatchesColumn", () => {
  it("keeps a null filter on a nullable column and hides it otherwise", () => {
    expect(filterMatchesColumn(user, { column: "userId", type: "null" })).toBe(
      true,
    );
    expect(filterMatchesColumn(user, { column: "User", type: "null" })).toBe(
      true,
    );
    expect(
      filterMatchesColumn(
        { ...user, nullable: false },
        { column: "userId", type: "null" },
      ),
    ).toBe(false);
    expect(
      filterMatchesColumn(user, { column: "sessionId", type: "null" }),
    ).toBe(false);
  });
});
